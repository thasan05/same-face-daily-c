import datetime as dt
import json
import shutil

import psycopg
import pytest

from sfe.backup import mirror, pg_env, plan_prune, restore, run_backup
from sfe.importers.db_import import import_export
from tests.fixtures.builder import build_export, daily_posts

UTC = dt.UTC


def test_retention_policy():
    now = dt.datetime(2028, 6, 15, tzinfo=UTC)
    keys = []
    t = dt.datetime(2026, 1, 1, 3, 17, tzinfo=UTC)
    while t <= now:
        keys.append(f"backups/db/{t:%Y/%m}/sfe-{t:%Y%m%dT%H%M%SZ}.dump.age")
        t += dt.timedelta(days=1)
    delete = set(plan_prune(keys, now))
    kept = [k for k in keys if k not in delete]
    recent = [k for k in kept if k >= "backups/db/2028/06/sfe-20280601"]
    assert len(recent) == 14                                            # every backup of the last 14 days
    assert "backups/db/2026/12/sfe-20261231T031700Z.dump.age" in kept   # newest of each year, forever
    assert "backups/db/2026/01/sfe-20260131T031700Z.dump.age" not in kept  # older than 24 months
    assert "backups/db/2027/01/sfe-20270131T031700Z.dump.age" in kept   # newest of each month for 24 months
    months = {k.split("/")[2] + k.split("/")[3] for k in kept if k >= "backups/db/2026/06/sfe-20260615"}
    assert len(months) == 25
    assert len(kept) < 45


def test_pg_env_keeps_password_out_of_arguments():
    url, env = pg_env("postgresql://worker:s3cret@db.example.com:5432/postgres?sslmode=require")
    assert "s3cret" not in url and env["PGPASSWORD"] == "s3cret"
    assert "sslmode=require" in url


@pytest.mark.db
@pytest.mark.skipif(not shutil.which("pg_dump"), reason="pg_dump not installed")
def test_backup_restore_roundtrip(conn, db_url, storage, tmp_path, monkeypatch):
    import_export(conn, storage, build_export(tmp_path / "a.zip", daily_posts(1, 4), as_zip=True))

    class S:
        state_dir = tmp_path
        backup_age_recipient = None
        def require_db(self):
            return db_url

    server = psycopg.conninfo.make_conninfo(db_url, dbname="postgres")
    monkeypatch.setenv("SFE_RESTORE_TEST_URL", server)
    out = run_backup(conn, S(), storage, drill=True)
    assert out["row_counts"]["photos"] == 4 and out["restore_drill"] == out["row_counts"]
    assert conn.execute("select status, restore_tested_at is not null as tested from archive.backups").fetchone() \
        == {"status": "succeeded", "tested": True}

    dump = tmp_path / "restore.dump"
    dump.write_bytes(storage.get_bytes("private", out["key"]))
    meta = json.loads(storage.get_bytes("private", out["key"] + ".json"))
    target = f"sfe_restored_{tmp_path.name[-8:]}".replace("-", "_").lower()
    with psycopg.connect(server, autocommit=True) as c:
        c.execute(f'create database "{target}"')
    try:
        target_url = psycopg.conninfo.make_conninfo(db_url, dbname=target)
        found = restore(dump, target_url, meta["row_counts"])
        assert found["photos"] == 4
        with pytest.raises(RuntimeError, match="empty database"):
            restore(dump, target_url)
    finally:
        with psycopg.connect(server, autocommit=True) as c:
            c.execute(f'drop database "{target}" with (force)')


@pytest.mark.db
def test_mirror_copies_and_verifies_originals(conn, storage, tmp_path):
    import_export(conn, storage, build_export(tmp_path / "a.zip", daily_posts(1, 3), as_zip=True))
    dest = tmp_path / "mirror"
    first = mirror(storage, dest)
    assert first["copied"] == 4  # 3 originals + 1 preserved export
    assert mirror(storage, dest) == {"copied": 0, "already_present": 4}
