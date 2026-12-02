"""Collector entry points: scheduled collection, connection checks, folder browsing, recovery."""
from __future__ import annotations

import datetime as dt
import logging
import zlib
from pathlib import Path

import psycopg

from ..db import get_settings, jsonb
from ..jobs import JobContext, handler
from .drive import DriveClient, GoogleDriveClient, collect

log = logging.getLogger(__name__)
LOCK_ID = zlib.crc32(b"sfe-collect")


def make_client(settings) -> DriveClient:
    import os
    path = settings.drive_credentials_file or os.environ.get("GOOGLE_APPLICATION_CREDENTIALS")
    if not path:
        raise RuntimeError("No Google credentials: set SFE_DRIVE_CREDENTIALS_FILE (or configure workload identity)")
    return GoogleDriveClient(path, settings.drive_auth_mode)


def recover_stale_imports(conn: psycopg.Connection, older_than: dt.timedelta = dt.timedelta(hours=2)) -> int:
    """Imports interrupted by a crash/restart are marked failed so the collector retries them."""
    with conn.transaction():
        rows = conn.execute("""update archive.imports set status = 'failed', finished_at = now(),
                               error = 'interrupted (worker restarted); will be retried'
                               where status in ('importing', 'downloading') and started_at < now() - %s
                               returning id""", (older_than,)).fetchall()
        if rows:
            conn.execute("""update archive.collector_files set status = 'failed'
                            where import_id = any(%s) and status = 'queued'""", ([r["id"] for r in rows],))
    return len(rows)


def _set(conn, key, value):
    conn.execute("""insert into archive.project_settings (key, value) values (%s, %s)
                    on conflict (key) do update set value = excluded.value""", (key, jsonb(value)))


def run_collect(conn: psycopg.Connection, settings, storage, client: DriveClient | None = None,
                force: bool = False, now: dt.datetime | None = None) -> dict:
    now = now or dt.datetime.now(dt.UTC)
    got = conn.execute("select pg_try_advisory_lock(%s) as ok", (LOCK_ID,)).fetchone()["ok"]
    if not got:
        return {"skipped": "another collection is running"}
    try:
        recovered = recover_stale_imports(conn)
        cfg = get_settings(conn)
        folder = cfg.get("drive_folder_id")
        if not folder:
            return {"skipped": "no Google Drive folder configured", "recovered": recovered}
        interval = float(cfg.get("poll_interval_hours") or 6)
        last = cfg.get("last_collect_at")
        if last and not force:
            elapsed = now - dt.datetime.fromisoformat(last)
            if elapsed < dt.timedelta(hours=interval) - dt.timedelta(minutes=5):
                return {"skipped": f"last check {elapsed} ago (interval {interval} h)"}
        client = client or make_client(settings)
        staging = Path(settings.state_dir) / "staging"
        results = collect(conn, storage, client, folder, staging, now)
        summary = {"checked_at": now.isoformat(), "imported": results, "recovered": recovered}
        with conn.transaction():
            _set(conn, "last_collect_at", now.isoformat())
            _set(conn, "last_collect_result", summary)
        return summary
    except Exception as e:
        with conn.transaction():
            _set(conn, "last_collect_result", {"checked_at": now.isoformat(), "error": f"{type(e).__name__}: {e}"})
        raise
    finally:
        conn.execute("select pg_advisory_unlock(%s)", (LOCK_ID,))


@handler("collect_drive")
def collect_job(ctx: JobContext, payload: dict) -> dict:
    return run_collect(ctx.conn, ctx.settings, ctx.storage, force=bool(payload.get("force")))


@handler("drive_check")
def drive_check(ctx: JobContext, payload: dict) -> dict:
    """Admin 'Test connection': can we see the folder, and what is in it?"""
    from .drive import find_candidates

    folder = payload.get("folder_id") or get_settings(ctx.conn).get("drive_folder_id")
    if not folder:
        return {"ok": False, "error": "no folder configured"}
    client = make_client(ctx.settings)
    meta = client.get(folder)
    cands = find_candidates(client, folder)
    return {"ok": True, "folder": {"id": meta.id, "name": meta.name},
            "exports_found": [{"name": c.file.name, "kind": c.kind, "path": c.path,
                               "size": c.file.size, "modified": c.file.modified_time} for c in cands]}


@handler("drive_list_folders")
def drive_list_folders(ctx: JobContext, payload: dict) -> dict:
    """Folders visible to the worker's Google identity (for the admin folder picker)."""
    client = make_client(ctx.settings)
    parent = payload.get("parent", "root")
    return {"parent": parent, "folders": [{"id": f.id, "name": f.name} for f in client.folders(parent)]}
