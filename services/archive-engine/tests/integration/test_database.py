"""Importer, chronology, corrections, security and immutability against real PostgreSQL."""
import datetime as dt
import hashlib
import io
import zipfile

import psycopg
import pytest
from PIL import Image

from sfe import handlers  # noqa: F401  (registers job handlers)
from sfe.chronology_service import reanalyze
from sfe.db import connect, jsonb
from sfe.importers.db_import import import_export
from sfe.jobs import claim, drain, enqueue, fail
from tests.fixtures.builder import Post, build_export, daily_posts, shown_text

pytestmark = pytest.mark.db


def typo_archive():
    """Days 280..299 with the November quirks: Day 298 captioned 'Day 288, October 25.'"""
    posts = daily_posts(280, 299)
    for p in posts:
        if p.caption.startswith("Day 298,"):
            p.caption = "Day 288, October 25."
    return posts


# The synthetic archives start at Day 280, so Days 1-279 are (correctly) reported missing; ignore those.
OPEN_RELEVANT = """select kind, day_number from archive.chronology_warnings
                   where status = 'open' and not (kind = 'missing_day' and day_number < 280)"""


def photo_by_caption(conn, caption):
    return conn.execute("""select p.* from archive.photos p join archive.photo_current_source s on s.photo_id = p.id
                           where s.original_caption = %s""", (caption,)).fetchone()


def test_import_creates_photos_and_publishes_only_verified(conn, storage, tmp_path):
    z = build_export(tmp_path / "e.zip", typo_archive(), as_zip=True)
    out = import_export(conn, storage, z)
    assert out.status == "completed" and out.new_photos == 20
    vis = dict(conn.execute("select visibility, count(*) from archive.photos group by 1").fetchall()
               and [(r["visibility"], r["count"]) for r in
                    conn.execute("select visibility, count(*) from archive.photos group by 1")])
    assert vis == {"public": 19, "pending": 1}
    typo = photo_by_caption(conn, "Day 288, October 25.")
    assert typo["verification"] == "needs_review" and typo["visibility"] == "pending"
    kinds = sorted((r["kind"], r["day_number"]) for r in conn.execute(OPEN_RELEVANT))
    assert kinds == [("date_mismatch", 288), ("duplicate_day", 288), ("missing_day", 298)]
    # originals stored, content-addressed and private
    assert len(storage.list("private", "originals/")) == 20
    assert storage.list("private", "exports/")
    assert storage.list("public") == []


def test_reimport_same_file_is_duplicate_and_changes_nothing(conn, storage, tmp_path):
    z = build_export(tmp_path / "e.zip", daily_posts(1, 5), as_zip=True)
    import_export(conn, storage, z)
    before = conn.execute("select count(*) from archive.source_records").fetchone()["count"]
    out = import_export(conn, storage, z)
    assert out.status == "duplicate"
    assert conn.execute("select count(*) from archive.source_records").fetchone()["count"] == before
    assert conn.execute("select count(*) from archive.photos").fetchone()["count"] == 5


def test_overlapping_export_adds_only_new_photos(conn, storage, tmp_path):
    import_export(conn, storage, build_export(tmp_path / "a.zip", daily_posts(1, 5), as_zip=True))
    out = import_export(conn, storage, build_export(tmp_path / "b", daily_posts(1, 8), as_zip=False))
    assert (out.new_photos, out.unchanged_photos) == (3, 5)
    assert conn.execute("select count(*) from archive.photos").fetchone()["count"] == 8


def test_incremental_export_does_not_flag_absences(conn, storage, tmp_path):
    import_export(conn, storage, build_export(tmp_path / "a.zip", daily_posts(1, 5), as_zip=True))
    header = [("2026-02-01T08:00Z", "Sunday 1 February 2026 at 00:00 UTC"),
              ("2026-01-05T08:00Z", "5 January 2026 at 00:00"), ("2026-02-01T07:00Z", "31 January 2026 at 23:00")]
    import_export(conn, storage, build_export(tmp_path / "b.zip", daily_posts(6, 9), as_zip=True, header=header))
    assert conn.execute("select count(*) from archive.photos where absent_since_import is not null"
                        ).fetchone()["count"] == 0
    assert conn.execute("select count(*) from archive.photos").fetchone()["count"] == 9


def test_full_history_export_flags_but_never_deletes_missing_photos(conn, storage, tmp_path):
    import_export(conn, storage, build_export(tmp_path / "a.zip", daily_posts(1, 5), as_zip=True))
    posts = daily_posts(1, 5)
    del posts[2]
    import_export(conn, storage, build_export(tmp_path / "b.zip", posts, as_zip=True))
    rows = conn.execute("select absent_since_import is not null as absent from archive.photos").fetchall()
    assert len(rows) == 5 and sum(r["absent"] for r in rows) == 1


def test_caption_edit_is_versioned_and_flagged(conn, storage, tmp_path):
    import_export(conn, storage, build_export(tmp_path / "a.zip", daily_posts(1, 3), as_zip=True))
    posts = daily_posts(1, 3)
    posts[1].caption = "Day 2, January 2. Edited later"
    out = import_export(conn, storage, build_export(tmp_path / "b.zip", posts, as_zip=True))
    assert out.caption_changes == 1
    p = photo_by_caption(conn, "Day 2, January 2. Edited later")
    versions = conn.execute("select original_caption from archive.source_records where photo_id = %s order by id",
                            (p["id"],)).fetchall()
    assert [v["original_caption"] for v in versions] == ["Day 2, January 2.", "Day 2, January 2. Edited later"]
    w = conn.execute("select details from archive.chronology_warnings where kind = 'caption_changed'").fetchone()
    assert w["details"]["before"] == "Day 2, January 2."


def apply_override(conn, photo_id, field, value, reason="owner fix", actor="owner@example.com"):
    with conn.transaction():
        conn.execute("select set_config('sfe.actor', %s, true)", (actor,))
        conn.execute("""update archive.date_overrides set superseded_at = now()
                        where photo_id = %s and field = %s and superseded_at is null""", (photo_id, field))
        conn.execute("""insert into archive.date_overrides (photo_id, field, value, reason, created_by)
                        values (%s, %s, %s, %s, %s)""", (photo_id, field, jsonb(value), reason, actor))
        reanalyze(conn)


def test_owner_correction_resolves_warnings_and_survives_reimport(conn, storage, tmp_path):
    posts = typo_archive()
    import_export(conn, storage, build_export(tmp_path / "a.zip", posts, as_zip=True))
    typo = photo_by_caption(conn, "Day 288, October 25.")
    apply_override(conn, typo["id"], "day_number", 298, "Typo: Day 298 (Oct 25)")
    row = conn.execute("select * from archive.photo_chronology where id = %s", (typo["id"],)).fetchone()
    assert (row["day_number"], row["parsed_day_number"], row["verification"]) == (298, 288, "owner_verified")
    assert row["original_caption"] == "Day 288, October 25."  # caption untouched
    assert conn.execute(OPEN_RELEVANT).fetchall() == []
    obsolete = conn.execute("select count(*) from archive.chronology_warnings where status = 'obsolete'"
                            ).fetchone()["count"]
    assert obsolete == 3

    # A later, larger export with the same uncorrected caption must not undo the correction.
    more = typo_archive() + daily_posts(300, 302)
    import_export(conn, storage, build_export(tmp_path / "b.zip", more, as_zip=True))
    row = conn.execute("select day_number, verification from archive.photo_chronology where id = %s",
                       (typo["id"],)).fetchone()
    assert (row["day_number"], row["verification"]) == (298, "owner_verified")
    assert conn.execute(OPEN_RELEVANT).fetchall() == []
    audit = conn.execute("select actor from archive.audit_logs where table_name = 'date_overrides'").fetchall()
    assert audit and audit[0]["actor"] == "owner@example.com"


def test_corrections_are_immutable_and_history_kept(conn, storage, tmp_path):
    import_export(conn, storage, build_export(tmp_path / "a.zip", daily_posts(1, 2), as_zip=True))
    pid = conn.execute("select id from archive.photos limit 1").fetchone()["id"]
    apply_override(conn, pid, "caption_display", "first")
    apply_override(conn, pid, "caption_display", "second")
    rows = conn.execute("select value, superseded_at from archive.date_overrides order by id").fetchall()
    assert [r["value"] for r in rows] == ["first", "second"] and rows[0]["superseded_at"] is not None
    with pytest.raises(psycopg.errors.RaiseException):
        conn.execute("update archive.date_overrides set value = '\"x\"'")
    with pytest.raises(psycopg.errors.RaiseException):
        conn.execute("delete from archive.date_overrides")


def test_originals_and_history_are_immutable(conn, storage, tmp_path):
    import_export(conn, storage, build_export(tmp_path / "a.zip", daily_posts(1, 1), as_zip=True))
    with pytest.raises(psycopg.errors.RaiseException):
        conn.execute("update archive.photos set original_sha256 = 'x'")
    with pytest.raises(psycopg.errors.RaiseException):
        conn.execute("delete from archive.photos")
    with pytest.raises(psycopg.errors.RaiseException):
        conn.execute("update archive.source_records set original_caption = 'x'")
    with pytest.raises(psycopg.errors.RaiseException):
        conn.execute("delete from archive.audit_logs")


def test_different_bytes_for_same_media_key_are_preserved_and_flagged(conn, storage, tmp_path):
    posts = daily_posts(1, 1)
    import_export(conn, storage, build_export(tmp_path / "a.zip", posts, as_zip=True))
    from tests.fixtures.builder import make_image
    out = import_export(conn, storage, build_export(tmp_path / "b.zip", posts, as_zip=True,
                                                    images={posts[0].media[0]: make_image(999)}))
    assert out.identity_conflicts == 1
    assert len(storage.list("private", "originals/")) == 2
    p = conn.execute("select original_sha256 from archive.photos").fetchone()
    first = conn.execute("select file_sha256 from archive.source_records order by id limit 1").fetchone()
    assert p["original_sha256"] == first["file_sha256"]  # the first original is kept


def test_bad_export_is_marked_needs_attention(conn, storage, tmp_path):
    z = tmp_path / "x.zip"
    with zipfile.ZipFile(z, "w") as f:
        f.writestr("readme.txt", "not an export")
    out = import_export(conn, storage, z)
    assert out.status == "needs_attention"
    row = conn.execute("select status, error from archive.imports").fetchone()
    assert row["status"] == "needs_attention" and "posts" in row["error"]
    assert conn.execute("select count(*) from archive.photos").fetchone()["count"] == 0


def test_variants_job_strips_metadata_and_publishes_manifest(ctx, tmp_path):
    exif = Image.Exif()
    exif[0x010F] = "Apple"
    exif.get_ifd(0x8825)[1] = "N"
    from tests.fixtures.builder import make_image
    posts = daily_posts(1, 2)
    imgs = {posts[0].media[0]: make_image(1, size=(1800, 1800), exif=exif.tobytes())}
    import_export(ctx.conn, ctx.storage, build_export(tmp_path / "a.zip", posts, as_zip=True, images=imgs))
    n = drain(ctx, "t", kinds=["variants", "publish_site"])
    assert n == 3
    keys = [k for k, _ in ctx.storage.list("public", "photos/")]
    assert ctx.storage.list("private", "photos/") == []  # both photos are public: each file exists once
    assert any(k.endswith(".avif") for k in keys) and any(k.endswith(".jpg") for k in keys)
    for k in keys:
        if k.endswith(".jpg"):
            assert len(Image.open(io.BytesIO(ctx.storage.get_bytes("public", k))).getexif()) == 0
    widths = sorted({int(k.split("/w")[1].split("-")[0]) for k in keys if "/w" in k})
    assert widths == [320, 640, 1080, 1600]  # capped at 1600, never upscaled
    import json
    index = json.loads(ctx.storage.get_bytes("public", "manifest/v1/index.json"))
    photos = json.loads(ctx.storage.get_bytes("public", "manifest/v1/photos-2026.json"))
    assert index["stats"]["total_photographs"] == 2 and len(photos["photos"]) == 2
    blob = json.dumps(index) + json.dumps(photos)
    assert "original_storage_key" not in blob and "media_key" not in blob and "originals/" not in blob


def test_hidden_photo_variants_are_removed_from_public_bucket(ctx, tmp_path):
    import_export(ctx.conn, ctx.storage, build_export(tmp_path / "a.zip", typo_archive(), as_zip=True))
    drain(ctx, "t", kinds=["variants", "publish_site"])
    pending = {"id": str(photo_by_caption(ctx.conn, "Day 288, October 25.")["id"])}
    public_keys = {k for k, _ in ctx.storage.list("public", "photos/")}
    assert not any(pending["id"] in k for k in public_keys)        # pending: never published
    assert any(pending["id"] in k for k, _ in ctx.storage.list("private", "photos/"))
    victim = {"id": str(photo_by_caption(ctx.conn, "Day 281, October 8.")["id"])}
    assert any(victim["id"] in k for k in public_keys)
    with ctx.conn.transaction():
        ctx.conn.execute("update archive.photos set visibility = 'hidden' where id = %s", (victim["id"],))
    from sfe.handlers import publish_site
    with ctx.conn.transaction():
        publish_site(ctx, {})
    assert not any(victim["id"] in k for k, _ in ctx.storage.list("public", "photos/"))
    assert any(victim["id"] in k for k, _ in ctx.storage.list("private", "photos/"))  # moved back, not lost
    buckets = {r["bucket"] for r in ctx.conn.execute(
        "select bucket from archive.photo_assets where photo_id = %s", (victim["id"],))}
    assert buckets == {"private"}
    # approving it again moves the same files back to the public bucket
    with ctx.conn.transaction():
        ctx.conn.execute("update archive.photos set visibility = 'public' where id = %s", (victim["id"],))
        publish_site(ctx, {})
    assert any(victim["id"] in k for k, _ in ctx.storage.list("public", "photos/"))
    assert not any(victim["id"] in k for k, _ in ctx.storage.list("private", "photos/"))


def test_job_queue_dedupe_backoff_and_dead_letter(conn):
    with conn.transaction():
        a = enqueue(conn, "noop", {}, dedupe_key="k")
        b = enqueue(conn, "noop", {}, dedupe_key="k")
    assert a and b is None
    with conn.transaction():
        conn.execute("update archive.processing_jobs set max_attempts = 2")
    job = claim(conn, "w1")
    assert job["attempts"] == 1 and claim(conn, "w2") is None  # locked
    assert fail(conn, job, "boom") == "queued"
    with conn.transaction():
        conn.execute("update archive.processing_jobs set run_after = now()")
    job = claim(conn, "w1")
    assert fail(conn, job, "boom again") == "dead"


def test_expired_lease_is_reclaimed(conn):
    with conn.transaction():
        enqueue(conn, "noop", {})
    claim(conn, "crashed-worker")
    with conn.transaction():
        conn.execute("update archive.processing_jobs set locked_until = now() - interval '1 minute'")
    job = claim(conn, "w2")
    assert job and job["locked_by"] == "w2" and job["attempts"] == 2


def test_unknown_job_kind_fails_visibly(ctx):
    with ctx.conn.transaction():
        enqueue(ctx.conn, "does_not_exist", {}, max_attempts=1)
    drain(ctx, "t")
    row = ctx.conn.execute("select status, last_error from archive.processing_jobs").fetchone()
    assert row["status"] == "dead" and "no handler" in row["last_error"]


# ── Role security ─────────────────────────────────────────────────────────────────────
@pytest.fixture
def role_conn(db_url):
    conns, users = [], []

    def make(role):
        import uuid
        su = psycopg.connect(db_url, autocommit=True)
        user = f"{role}_t{uuid.uuid4().hex[:8]}"
        users.append(user)
        su.execute(f"create role {user} login password 'pw' in role {role}")
        su.close()
        host_url = psycopg.conninfo.make_conninfo(db_url, user=user, password="pw")
        c = connect(host_url, actor=role)
        conns.append(c)
        return c
    yield make
    for c in conns:
        c.close()
    with psycopg.connect(db_url, autocommit=True) as su:
        for u in users:
            su.execute(f"drop owned by {u}")
            su.execute(f"drop role {u}")


def test_public_role_sees_only_public_views(conn, storage, tmp_path, role_conn):
    import_export(conn, storage, build_export(tmp_path / "a.zip", typo_archive(), as_zip=True))
    pub = role_conn("sfe_public_web")
    assert pub.execute("select count(*) from public_api.photos").fetchone()["count"] == 19
    assert pub.execute("select current_day_number from public_api.stats").fetchone()["current_day_number"] > 0
    cols = [d.name for d in pub.execute("select * from public_api.photos limit 1").description]
    assert "media_key" not in cols and "original_caption" not in cols
    for sql in ("select * from archive.photos", "select * from archive.source_records",
                "select * from archive.admin_users", "insert into archive.processing_jobs (kind) values ('x')"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            pub.execute(sql)


def test_admin_role_can_correct_but_not_destroy(conn, storage, tmp_path, role_conn):
    import_export(conn, storage, build_export(tmp_path / "a.zip", daily_posts(1, 2), as_zip=True))
    admin = role_conn("sfe_admin_web")
    pid = admin.execute("select id from archive.photos limit 1").fetchone()["id"]
    admin.execute("""insert into archive.date_overrides (photo_id, field, value, reason, created_by)
                     values (%s, 'approval', 'true', 'ok', 'owner')""", (pid,))
    admin.execute("update archive.photos set visibility = 'hidden' where id = %s", (pid,))
    admin.execute("insert into archive.processing_jobs (kind) values ('reanalyze')")
    for sql in ("delete from archive.photos", "update archive.photos set original_storage_key = 'x'",
                "delete from archive.date_overrides", "update archive.source_records set original_caption = 'x'",
                "delete from archive.audit_logs", "insert into archive.photos (media_key) values ('x')"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            admin.execute(sql)
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        admin.execute("insert into archive.processing_jobs (kind, status) values ('x', 'succeeded')")


def test_current_day_number_uses_project_timezone(conn):
    row = conn.execute("""select archive.current_day_number() as n,
                                 ((now() at time zone 'Asia/Dhaka')::date - date '2026-01-01') + 1 as expected"""
                       ).fetchone()
    assert row["n"] == row["expected"]


def test_multiple_photos_per_day_are_all_public_with_sequence(conn, storage, tmp_path):
    d = dt.date(2026, 1, 3)
    posts = [Post("Day 3, January 3.", shown_text(dt.datetime(2026, 1, 3, 5, 0)), ["media/posts/a.jpg"]),
             Post("Day 3, January 3.", shown_text(dt.datetime(2026, 1, 3, 6, 0)), ["media/posts/b.jpg"])]
    import_export(conn, storage, build_export(tmp_path / "a.zip", posts, as_zip=True))
    rows = conn.execute("select day_number, day_sequence, day_count, capture_date from public_api.photos "
                        "order by day_sequence").fetchall()
    assert [(r["day_sequence"], r["day_count"]) for r in rows] == [(1, 2), (2, 2)]
    assert rows[0]["capture_date"] == d


def test_large_export_archive_is_stored_in_parts(conn, storage, tmp_path, monkeypatch):
    import json

    monkeypatch.setenv("SFE_MAX_OBJECT_MB", "0.05")  # ~52 KB per object
    zpath = build_export(tmp_path / "big.zip", daily_posts(1, 6), as_zip=True)
    out = import_export(conn, storage, zpath, source="upload", source_name="big.zip")
    assert out.status == "completed"
    keys = [k for k, _ in storage.list("private", "exports/")]
    manifest_key = next(k for k in keys if k.endswith(".parts.json"))
    m = json.loads(storage.get_bytes("private", manifest_key))
    parts = sorted(k for k in keys if ".part0" in k)
    assert len(parts) == len(m["parts"]) >= 2
    joined = b"".join(storage.get_bytes("private", k) for k in parts)
    assert len(joined) == m["bytes"] == zpath.stat().st_size
    assert hashlib.sha256(joined).hexdigest() == m["sha256"]
    # re-import is a duplicate and does not upload again
    assert import_export(conn, storage, zpath, source="upload", source_name="big.zip").status == "duplicate"


def test_worker_role_has_every_privilege_the_worker_code_uses(conn):
    """Tests run as a superuser, so check the worker role's grants for each write the code makes."""
    import re
    from pathlib import Path

    src = Path(__file__).resolve().parents[2] / "src" / "sfe"
    code = "\n".join(p.read_text() for p in src.rglob("*.py"))
    needed = {("delete", t) for t in re.findall(r"delete from archive\.(\w+)", code)}
    needed |= {("insert", t) for t in re.findall(r"insert into archive\.(\w+)", code)}
    needed |= {("update", t) for t in re.findall(r"update archive\.(\w+)", code)}
    missing = [(priv, t) for priv, t in sorted(needed)
               if not conn.execute("select has_table_privilege('sfe_worker', %s, %s) as ok",
                                   (f"archive.{t}", priv)).fetchone()["ok"]]
    assert not missing, missing


def test_face_crops_are_published_with_colours_and_withdrawn_with_the_photo(ctx, tmp_path):
    import json

    import numpy as np

    from sfe.handlers import publish_site
    from sfe.vision import face as F
    from sfe.vision.jobs import aligned_key, face_crops

    import_export(ctx.conn, ctx.storage, build_export(tmp_path / "a.zip", daily_posts(1, 2), as_zip=True))
    drain(ctx, "t", kinds=["variants", "publish_site"])
    pid = str(ctx.conn.execute("select id from public_api.photos order by day_number limit 1").fetchone()["id"])
    aligned = np.full((1024, 1024, 3), (40, 40, 200), np.uint8)          # red (BGR) "shirt"...
    aligned[:400] = (220, 230, 235)                                         # ...on a pale wall
    with ctx.conn.transaction():
        ctx.storage.put_bytes("private", aligned_key(pid), F.encode_jpeg(aligned, 92), overwrite=True)
        ctx.conn.execute("""insert into archive.face_analyses (photo_id, detector, detector_version, status)
                            values (%s, %s, %s, 'ok')""", (pid, F.DETECTOR, F.DETECTOR_VERSION))
        out = face_crops(ctx, {"photo_id": pid})
    assert out["made"] == 2 and out["bucket"] == "public"
    shirt = out["colours"]["shirt"]
    assert int(shirt[1:3], 16) > 150 and int(shirt[5:7], 16) < 90         # reddish
    with ctx.conn.transaction():
        publish_site(ctx, {})
    photos = json.loads(ctx.storage.get_bytes("public", "manifest/v1/photos-2026.json"))["photos"]
    p = next(x for x in photos if x["id"] == pid)
    assert set(p["face"]) == {"384", "768"} and p["colours"]["shirt"] == shirt
    assert all(a["v"].startswith("w") for a in p["assets"])                # faces never mixed into display
    for k in p["face"].values():
        assert ctx.storage.get_bytes("public", k)[:2] == b"\xff\xd8"
    # hiding the photo withdraws its faces too; the manifest no longer lists it
    with ctx.conn.transaction():
        ctx.conn.execute("update archive.photos set visibility = 'hidden' where id = %s", (pid,))
        publish_site(ctx, {})
    assert not any(pid in k for k, _ in ctx.storage.list("public", "photos/"))
    assert {r["bucket"] for r in ctx.conn.execute(
        "select bucket from archive.photo_assets where photo_id = %s and kind = 'face_crop'", (pid,))} == {"private"}
