import datetime as dt
import hashlib
from pathlib import Path

import pytest

from sfe import handlers  # noqa: F401
from sfe.collectors import jobs as cjobs  # noqa: F401
from sfe.collectors.drive import FOLDER_MIME, DriveClient, DriveFile, collect, poll
from sfe.collectors.jobs import recover_stale_imports, run_collect
from sfe.db import jsonb
from sfe.health import check
from sfe.notifications import notify
from sfe.notifications.jobs import import_message
from tests.fixtures.builder import build_export, daily_posts

pytestmark = pytest.mark.db
T0 = dt.datetime(2026, 12, 22, 12, 0, tzinfo=dt.UTC)


class FakeDrive(DriveClient):
    def __init__(self):
        root = DriveFile("root-folder", "IG", FOLDER_MIME, None, None, T0)
        self.items: dict[str, dict] = {"root-folder": {"file": root, "parent": None, "data": None}}
        self.n = 0
        self.downloads = 0
        self.corrupt: set[str] = set()

    def add(self, parent, name, data=None, folder=False, modified=T0 - dt.timedelta(hours=2)):
        self.n += 1
        fid = f"f{self.n}"
        md5 = None if folder else hashlib.md5(data).hexdigest()
        f = DriveFile(fid, name, FOLDER_MIME if folder else ("application/zip" if name.endswith(".zip")
                                                              else "text/html"), None if folder else len(data),
                      md5, modified)
        self.items[fid] = {"file": f, "parent": parent, "data": data}
        return fid

    def add_tree(self, parent, local: Path):
        fid = self.add(parent, local.name, folder=True)
        for p in sorted(local.iterdir()):
            if p.is_dir():
                self.add_tree(fid, p)
            else:
                self.add(fid, p.name, p.read_bytes())
        return fid

    def get(self, file_id):
        return self.items[file_id]["file"]

    def children(self, folder_id):
        return [v["file"] for v in self.items.values() if v["parent"] == folder_id]

    def download(self, file_id, dest):
        self.downloads += 1
        dest.parent.mkdir(parents=True, exist_ok=True)
        data = self.items[file_id]["data"]
        dest.write_bytes(b"corrupted" if file_id in self.corrupt else data)


@pytest.fixture
def drive(tmp_path):
    d = FakeDrive()
    z = build_export(tmp_path / "meta-2026-Dec-22.zip", daily_posts(1, 4), as_zip=True)
    d.zip_id = d.add("root-folder", z.name, z.read_bytes())
    return d


def configure(conn, folder="root-folder"):
    with conn.transaction():
        conn.execute("update archive.project_settings set value = %s where key = 'drive_folder_id'", (jsonb(folder),))


def test_candidate_requires_two_stable_polls_and_settling(conn, storage, drive, tmp_path):
    assert poll(conn, drive, "root-folder", T0) == []          # first sighting
    assert len(poll(conn, drive, "root-folder", T0)) == 1      # unchanged on second poll -> ready


def test_fresh_upload_is_not_imported_until_settled(conn, drive, tmp_path):
    z = build_export(tmp_path / "late.zip", daily_posts(5, 6), as_zip=True)
    drive.add("root-folder", "late.zip", z.read_bytes(), modified=T0 - dt.timedelta(minutes=5))
    poll(conn, drive, "root-folder", T0)
    ready = poll(conn, drive, "root-folder", T0)
    assert [r["file"].name for r in ready] == ["meta-2026-Dec-22.zip"]


def test_changing_file_resets_stability(conn, drive):
    poll(conn, drive, "root-folder", T0)
    item = drive.items[drive.zip_id]
    f = item["file"]
    item["file"] = DriveFile(f.id, f.name, f.mime_type, (f.size or 0) + 1, "different", f.modified_time)
    assert poll(conn, drive, "root-folder", T0) == []


def test_collect_imports_zip_once_and_never_deletes(conn, storage, drive, tmp_path):
    poll(conn, drive, "root-folder", T0)
    res = collect(conn, storage, drive, "root-folder", tmp_path / "staging", T0)
    assert [r["status"] for r in res] == ["completed"]
    assert conn.execute("select count(*) from archive.photos").fetchone()["count"] == 4
    again = collect(conn, storage, drive, "root-folder", tmp_path / "staging", T0)
    assert again == [] and drive.downloads == 1
    assert drive.zip_id in drive.items  # nothing removed from Drive
    imp = conn.execute("select source, source_ref from archive.imports").fetchone()
    assert (imp["source"], imp["source_ref"]) == ("drive", drive.zip_id)
    assert not any((tmp_path / "staging").iterdir())  # staging cleaned


def test_extracted_folder_export_is_collected(conn, storage, tmp_path):
    d = FakeDrive()
    root = build_export(tmp_path / "x", daily_posts(1, 3), as_zip=False)
    d.add_tree("root-folder", root / "meta-2026-Nov-22-21-55-52")
    poll(conn, d, "root-folder", T0)
    res = collect(conn, storage, d, "root-folder", tmp_path / "staging", T0)
    assert [r["status"] for r in res] == ["completed"]
    assert conn.execute("select count(*) from archive.photos").fetchone()["count"] == 3


def test_checksum_mismatch_fails_and_retries_are_bounded(conn, storage, drive, tmp_path):
    drive.corrupt.add(drive.zip_id)
    poll(conn, drive, "root-folder", T0)
    for _ in range(7):
        collect(conn, storage, drive, "root-folder", tmp_path / "s", T0)
    row = conn.execute("select status, attempts, last_error from archive.collector_files").fetchone()
    assert row["status"] == "failed" and row["attempts"] == 5 and "checksum" in row["last_error"]
    assert conn.execute("select count(*) from archive.photos").fetchone()["count"] == 0


def test_run_collect_respects_interval_and_configuration(conn, storage, drive, tmp_path):
    class S:
        state_dir = tmp_path
    assert "no Google Drive folder" in run_collect(conn, S(), storage, drive, now=T0)["skipped"]
    configure(conn)
    first = run_collect(conn, S(), storage, drive, now=T0)
    assert first["imported"] == []          # first sighting only
    assert "skipped" in run_collect(conn, S(), storage, drive, now=T0 + dt.timedelta(hours=1))
    later = run_collect(conn, S(), storage, drive, now=T0 + dt.timedelta(hours=6))
    assert [r["status"] for r in later["imported"]] == ["completed"]


def test_stale_import_is_recovered(conn):
    with conn.transaction():
        conn.execute("""insert into archive.imports (source, source_ref, source_name, status, started_at)
                        values ('drive', 'x', 'x.zip', 'importing', now() - interval '3 hours')""")
    assert recover_stale_imports(conn) == 1
    assert conn.execute("select status from archive.imports").fetchone()["status"] == "failed"


def test_import_message_and_notify_without_channels(conn, storage, drive, tmp_path):
    poll(conn, drive, "root-folder", T0)
    res = collect(conn, storage, drive, "root-folder", tmp_path / "s", T0)
    event, subject, body = import_message(conn, res[0]["import_id"])
    assert "4 new photograph" in subject and "New photographs: 4" in body
    class S:
        smtp_host = smtp_from = telegram_bot_token = None
    assert notify(conn, S(), event, subject, body) == {"log": "no channel configured"}


def test_notify_email_uses_smtp(conn, monkeypatch):
    sent = []

    class FakeSMTP:
        def __init__(self, *a, **k):
            pass
        def __enter__(self):
            return self
        def __exit__(self, *a):
            return False
        def starttls(self, context=None):
            pass
        def login(self, u, p):
            pass
        def send_message(self, msg):
            sent.append(msg)

    monkeypatch.setattr("smtplib.SMTP", FakeSMTP)
    with conn.transaction():
        conn.execute("""update archive.project_settings set value = %s where key = 'notifications'""",
                     (jsonb({"email": "owner@example.com", "on": ["import"]}),))

    class S:
        smtp_host, smtp_port, smtp_from, smtp_user, smtp_password = "smtp.test", 587, "sfe@test", "u", "p"
        smtp_starttls = True
        telegram_bot_token = None
    assert notify(conn, S(), "import", "Hello", "Body") == {"email": "sent"}
    assert sent[0]["To"] == "owner@example.com" and sent[0]["Subject"] == "Hello"
    assert notify(conn, S(), "failure", "x", "y") == {"skipped": "event failure not subscribed"}


def test_health_reports_problems(conn, storage):
    r = check(conn, storage)
    assert not r["ok"]
    assert any("worker" in p for p in r["problems"]) and any("backup" in p for p in r["problems"])


def test_tick_runs_every_step_and_isolates_failures(ctx, monkeypatch):
    import sfe.backup
    from sfe import health
    from sfe.extra_commands import tick
    from sfe.jobs import enqueue

    calls = []
    monkeypatch.setattr(sfe.backup, "run_backup", lambda *a, **k: calls.append("backup") or {"key": "k"})
    monkeypatch.setattr(health, "run", lambda conn, s, st: {"ok": True})
    monkeypatch.setattr(cjobs, "run_collect", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("drive down")))
    with ctx.conn.transaction():
        enqueue(ctx.conn, "no_such_kind", {})
    out = tick(ctx, budget_minutes=5)
    assert out["steps"]["collect"] == {"ok": False, "error": "RuntimeError: drive down"}
    assert out["steps"]["jobs"]["ok"] and out["steps"]["jobs"]["result"]["processed"] == 1
    assert out["steps"]["backup"]["ok"] and calls == ["backup"]
    assert out["steps"]["health"]["ok"] and out["ok"] is False
    assert ctx.conn.execute("select count(*) as n from archive.worker_heartbeats").fetchone()["n"] == 1

    # a backup that succeeded recently is not repeated; a zero budget processes nothing
    with ctx.conn.transaction():
        ctx.conn.execute("insert into archive.backups (kind, status, finished_at) "
                         "values ('database', 'succeeded', now())")
    out = tick(ctx, budget_minutes=0, collect=False)
    assert "skipped" in out["steps"]["backup"]["result"] and calls == ["backup"]
    assert out["steps"]["jobs"]["result"]["processed"] == 0 and out["ok"] is True
