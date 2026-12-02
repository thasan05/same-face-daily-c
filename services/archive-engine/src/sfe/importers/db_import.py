"""Import an analysed export into PostgreSQL + object storage.

Guarantees
- Idempotent: an export with a SHA-256 already imported is recorded as `duplicate` and
  changes nothing; re-importing the same posts adds no photos.
- Transactional: every database change for one export happens in one transaction. Object
  uploads are content-addressed, so a rolled-back import leaves only harmless,
  re-usable objects behind.
- Corrections survive: the importer never writes `date_overrides`.
- Originals are immutable: a later export with different bytes for the same media key is
  preserved alongside and flagged; the first original is never replaced.
- Nothing is deleted: a photo missing from a *full-history* export is flagged, never removed.
"""
from __future__ import annotations

import datetime as dt
import logging
import tempfile
import zipfile
from dataclasses import dataclass
from pathlib import Path

import psycopg

from ..chronology_service import reanalyze
from ..db import get_settings, jsonb, project_calendar
from ..jobs import enqueue
from ..reports.inspection import render_markdown
from ..storage import Storage, original_key
from .analysis import ImportPlan, build_plan, summarize
from .model import ExportFormatError
from .source import sha256_file

log = logging.getLogger(__name__)


@dataclass
class ImportOutcome:
    import_id: str
    status: str
    new_photos: int = 0
    updated_photos: int = 0
    unchanged_photos: int = 0
    caption_changes: int = 0
    identity_conflicts: int = 0
    report: dict | None = None


def _zip_folder(folder: Path, dest: Path) -> None:
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        for p in sorted(folder.rglob("*")):
            if p.is_file() and not p.is_symlink():
                z.write(p, p.relative_to(folder).as_posix())


def _max_object_bytes() -> int:
    """Largest single object the storage accepts (Supabase free plan: 50 MB). Override with
    SFE_MAX_OBJECT_MB."""
    import os
    return int(float(os.environ.get("SFE_MAX_OBJECT_MB", "45")) * 1024 * 1024)


def _put_maybe_split(storage: Storage, key: str, src: Path) -> None:
    """Store src at key, or, when it is larger than one object may be, as key.part001, key.part002…
    plus key.parts.json (sizes and SHA-256 of the whole). Rejoin with: cat key.part* > file."""
    import json

    size = src.stat().st_size
    limit = _max_object_bytes()
    if size <= limit:
        storage.put_file("private", key, src, content_type="application/zip")
        return
    parts = []
    with src.open("rb") as f, tempfile.TemporaryDirectory() as td:
        i = 0
        while chunk := f.read(limit):
            i += 1
            part = Path(td) / f"part{i:03d}"
            part.write_bytes(chunk)
            storage.put_file("private", f"{key}.part{i:03d}", part, content_type="application/octet-stream")
            parts.append(len(chunk))
            part.unlink()
    manifest = {"key": key, "bytes": size, "sha256": sha256_file(src), "parts": parts}
    storage.put_bytes("private", f"{key}.parts.json", json.dumps(manifest, indent=1).encode(),
                      content_type="application/json")


def _preserve_export(storage: Storage, path: Path, sha: str) -> str:
    key = f"exports/{sha}.zip"
    if storage.exists("private", key) or storage.exists("private", f"{key}.parts.json"):
        return key
    if path.is_dir():
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td) / "export.zip"
            _zip_folder(path, tmp)
            _put_maybe_split(storage, key, tmp)
    else:
        _put_maybe_split(storage, key, path)
    return key


def _folder_sha(path: Path) -> str:
    import hashlib
    h = hashlib.sha256()
    for p in sorted(path.rglob("*")):
        if p.is_file() and not p.is_symlink():
            h.update(p.relative_to(path).as_posix().encode() + b"\0" + sha256_file(p).encode() + b"\n")
    return h.hexdigest()


def _warn(conn, key, kind, photo_ids, message, details, import_id, day=None):
    conn.execute("""
        insert into archive.chronology_warnings (key, kind, day_number, photo_ids, message, details,
                                                 first_import_id, last_import_id)
        values (%s, %s, %s, %s::uuid[], %s, %s, %s, %s)
        on conflict (key) do update set last_import_id = excluded.last_import_id, details = excluded.details
    """, (key, kind, day, photo_ids, message, jsonb(details), import_id, import_id))


def import_export(conn: psycopg.Connection, storage: Storage, path: str | Path, *, source: str = "local",
                  source_ref: str | None = None, source_name: str | None = None,
                  source_modified_at: dt.datetime | None = None, import_id: str | None = None,
                  enqueue_jobs: bool = True) -> ImportOutcome:
    path = Path(path)
    sha = _folder_sha(path) if path.is_dir() else sha256_file(path)
    size = sum(p.stat().st_size for p in path.rglob("*") if p.is_file()) if path.is_dir() else path.stat().st_size

    with conn.transaction():
        if import_id is None:
            import_id = conn.execute("""
                insert into archive.imports (source, source_ref, source_name, source_modified_at, source_bytes,
                                             source_sha256, status, started_at, attempts)
                values (%s, %s, %s, %s, %s, %s, 'importing', now(), 1) returning id::text
            """, (source, source_ref or str(path), source_name or path.name, source_modified_at, size, sha)
            ).fetchone()["id"]
        else:
            conn.execute("""update archive.imports set status = 'importing', started_at = now(),
                            attempts = attempts + 1, source_sha256 = %s, source_bytes = %s where id = %s""",
                         (sha, size, import_id))
        dup = conn.execute("""select id::text from archive.imports where source_sha256 = %s
                              and status = 'completed' and id <> %s""", (sha, import_id)).fetchone()
        if dup:
            conn.execute("""update archive.imports set status = 'duplicate', finished_at = now(),
                            error = %s where id = %s""", (f"identical to import {dup['id']}", import_id))
            log.info("duplicate export skipped", extra={"fields": {"import": import_id, "same_as": dup["id"]}})
            return ImportOutcome(import_id, "duplicate")

    try:
        start, tz = project_calendar(conn)
        settings = get_settings(conn)
        plan = build_plan(path, start, tz, similar_threshold=int(settings.get("similar_hash_threshold", 0)))
        if plan.integrity_problems:
            raise ExportFormatError("integrity check failed: " + "; ".join(plan.integrity_problems))
        export_key = _preserve_export(storage, path, sha)
        outcome = _apply(conn, storage, plan, import_id, export_key, settings)
    except ExportFormatError as e:
        with conn.transaction():
            conn.execute("""update archive.imports set status = 'needs_attention', error = %s, finished_at = now()
                            where id = %s""", (str(e), import_id))
        log.error("export needs attention", extra={"fields": {"import": import_id, "error": str(e)}})
        if enqueue_jobs:
            with conn.transaction():
                enqueue(conn, "notify_import", {"import_id": import_id}, dedupe_key=f"notify:{import_id}")
        return ImportOutcome(import_id, "needs_attention", report={"error": str(e)})
    except Exception as e:
        if conn.info.transaction_status != psycopg.pq.TransactionStatus.IDLE:
            conn.rollback()
        with conn.transaction():
            conn.execute("""update archive.imports set status = 'failed', error = %s, finished_at = now()
                            where id = %s""", (f"{type(e).__name__}: {e}", import_id))
        raise

    if enqueue_jobs:
        with conn.transaction():
            enqueue(conn, "notify_import", {"import_id": import_id}, dedupe_key=f"notify:{import_id}")
    return outcome


def _apply(conn: psycopg.Connection, storage: Storage, plan: ImportPlan, import_id: str, export_key: str,
           settings: dict) -> ImportOutcome:
    m = plan.manifest
    out = ImportOutcome(import_id, "completed")
    # Upload originals first (content-addressed, outside the DB transaction).
    from .source import ExportSource
    keys: dict[str, str] = {}
    with ExportSource(_plan_path(plan)) as src:
        for ph in plan.photos:
            assert ph.facts
            key = original_key(ph.facts.sha256, ph.facts.format)
            if not storage.exists("private", key):
                storage.put_immutable("private", key, src.read(ph.record.media_path), content_type="image/jpeg")
            keys[ph.record.media_path] = key

    new_ids: list[str] = []
    touched_ids: list[str] = []
    with conn.transaction():
        for ph in plan.photos:
            r, f = ph.record, ph.facts
            assert f
            existing = conn.execute(
                "select id::text, original_sha256 from archive.photos where media_key = %s", (r.media_key,)
            ).fetchone()
            if existing is None:
                same_bytes = conn.execute(
                    "select id::text, media_key from archive.photos where original_sha256 = %s", (f.sha256,)
                ).fetchall()
                pid = conn.execute("""
                    insert into archive.photos (media_key, first_import_id, original_sha256, original_storage_key,
                        original_bytes, original_format, width, height, phash, media_kind, carousel_index,
                        carousel_size, published_at, published_text, actual_capture_at, actual_capture_source)
                    values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) returning id::text
                """, (r.media_key, import_id, f.sha256, keys[r.media_path], f.bytes, f.format, f.width, f.height,
                      f.phash, r.media_kind, r.carousel_index, r.carousel_size, r.published_at, r.published_text,
                      f.capture_at, "exif" if f.capture_at else None)).fetchone()["id"]
                new_ids.append(pid)
                out.new_photos += 1
                if same_bytes:
                    out.identity_conflicts += 1
                    _warn(conn, f"identity_conflict:sha:{f.sha256}", "identity_conflict",
                          [pid] + [s["id"] for s in same_bytes],
                          "A new Instagram media key has exactly the same image bytes as an existing photo.",
                          {"media_keys": [r.media_key] + [s["media_key"] for s in same_bytes]}, import_id,
                          ph.parse.day_number)
                previous = None
            else:
                pid = existing["id"]
                previous = conn.execute("""select original_caption from archive.photo_current_source
                                           where photo_id = %s""", (pid,)).fetchone()
                if existing["original_sha256"] != f.sha256:
                    out.identity_conflicts += 1
                    _warn(conn, f"identity_conflict:bytes:{r.media_key}:{f.sha256}", "identity_conflict", [pid],
                          "This export contains different image bytes for an already archived photo. The first "
                          "original is kept; the new file is preserved for review.",
                          {"media_key": r.media_key, "kept_sha256": existing["original_sha256"],
                           "new_sha256": f.sha256, "new_storage_key": keys[r.media_path]}, import_id,
                          ph.parse.day_number)
            touched_ids.append(pid)

            inserted = conn.execute("""
                insert into archive.source_records (import_id, photo_id, media_key, media_path, record_index,
                    original_caption, published_at, published_text, updated_at_source, file_sha256, day_number,
                    capture_date, caption_year, parsing_status, parsing_rule, parsing_confidence, parser_version,
                    trailing_text, invalid_date, safe_metadata)
                values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                on conflict (import_id, media_path) do nothing returning id
            """, (import_id, pid, r.media_key, r.media_path, r.record_index, r.caption, r.published_at,
                  r.published_text, r.updated_at, f.sha256, ph.parse.day_number, ph.capture_date, ph.caption_year,
                  ph.parse.status if not ph.invalid_date else "invalid_date", ph.parse.rule, ph.parse.confidence,
                  ph.parse.parser_version, ph.parse.trailing_text, ph.invalid_date, jsonb(r.safe_metadata))
            ).fetchone()

            if previous is not None:
                if previous["original_caption"] != r.caption:
                    out.caption_changes += 1
                    _warn(conn, f"caption_changed:{r.media_key}:{import_id}", "caption_changed", [pid],
                          "The caption was edited on Instagram since the last export.",
                          {"before": previous["original_caption"], "after": r.caption}, import_id,
                          ph.parse.day_number)
                    out.updated_photos += 1
                elif inserted:
                    out.unchanged_photos += 1

            conn.execute("""
                insert into archive.photo_metadata (photo_id, source_type, camera_position, publish_mode,
                    exif_present, exif_camera_make, exif_camera_model, gps_present)
                values (%s,%s,%s,%s,%s,%s,%s,%s)
                on conflict (photo_id) do update set source_type = excluded.source_type,
                    camera_position = excluded.camera_position, publish_mode = excluded.publish_mode,
                    updated_at = now()
            """, (pid, r.safe_metadata.get("source_type"), r.safe_metadata.get("camera_position"),
                  r.safe_metadata.get("publish_mode"), f.has_exif, f.camera_make, f.camera_model, f.has_gps))

        for a, b, d in plan.similar_pairs:
            ids = conn.execute("select id::text from archive.photos where media_key = any(%s)", ([a, b],)).fetchall()
            _warn(conn, f"similar_photo:{min(a, b)}:{max(a, b)}", "similar_photo", [x["id"] for x in ids],
                  f"Two different files look nearly identical (perceptual distance {d}). Review; nothing was removed.",
                  {"media_keys": [a, b], "distance": d}, import_id)

        # A full-history export that lacks a known photo: flag it (never delete).
        if m.is_full_history:
            keys_in_export = [p.record.media_key for p in plan.photos]
            missing = conn.execute("""select id::text, media_key from archive.photos
                                      where media_kind = 'image' and not (media_key = any(%s))
                                        and absent_since_import is null""", (keys_in_export,)).fetchall()
            for row in missing:
                conn.execute("update archive.photos set absent_since_import = %s where id = %s",
                             (import_id, row["id"]))

        analysis = reanalyze(conn, import_id)

        if settings.get("auto_publish_verified", True) and new_ids:
            conn.execute("""update archive.photos set visibility = 'public',
                            visibility_reason = 'auto: chronology verified on import'
                            where id = any(%s::uuid[]) and visibility = 'pending' and verification = 'verified'""",
                         (new_ids,))

        summary = summarize(plan)
        summary["analysis"] = analysis
        counts = {"new": out.new_photos, "updated": out.updated_photos, "unchanged": out.unchanged_photos,
                  "caption_changes": out.caption_changes, "identity_conflicts": out.identity_conflicts,
                  "photos_in_export": len(plan.photos)}
        conn.execute("""
            update archive.imports set status = 'completed', finished_at = now(), error = null,
              structure_fingerprint = %s, adapter = %s, adapter_version = %s, account = %s, generated_at = %s,
              coverage_from = %s, coverage_to = %s, full_history = %s, display_offset_minutes = %s,
              source_storage_key = %s, counts = %s, report = %s, report_markdown = %s
            where id = %s
        """, (plan.structure_fingerprint, m.adapter, m.adapter_version, m.account, m.generated_at,
              m.coverage_from, m.coverage_to, m.is_full_history, m.display_utc_offset_minutes, export_key,
              jsonb(counts), jsonb(summary), render_markdown(plan, "Import report"), import_id))

        for pid in new_ids:
            enqueue(conn, "variants", {"photo_id": pid}, dedupe_key=f"variants:{pid}", priority=50)
            enqueue(conn, "face_analysis", {"photo_id": pid}, dedupe_key=f"face:{pid}", priority=60)
        if new_ids or out.caption_changes:
            enqueue(conn, "refresh_composites", {}, dedupe_key="refresh_composites", priority=200,
                    run_after=dt.datetime.now(dt.UTC) + dt.timedelta(minutes=2))
        enqueue(conn, "publish_site", {}, dedupe_key="publish_site", priority=150)
    out.report = {"counts": counts, "analysis": analysis}
    log.info("import completed", extra={"fields": {"import": import_id, **counts}})
    return out


def _plan_path(plan: ImportPlan) -> Path:
    assert plan.source_path is not None
    return plan.source_path
