"""Health checks + dead-man's-switch heartbeat (e.g. healthchecks.io).

The external heartbeat is what tells the owner when the VPS has silently stopped: if the
ping stops arriving, the monitoring service e-mails them even though the server cannot.
"""
from __future__ import annotations

import datetime as dt
import json
import urllib.request

from .db import get_settings, jsonb


def check(conn, storage) -> dict:
    now = dt.datetime.now(dt.UTC)
    problems: list[str] = []
    s = get_settings(conn)
    interval = float(s.get("poll_interval_hours") or 6)

    import os
    limit = int(os.environ.get("SFE_HEARTBEAT_MAX_MINUTES", "10"))  # scheduled (GitHub Actions) mode uses ~40
    hb = conn.execute("select worker, last_seen from archive.worker_heartbeats order by last_seen desc limit 1"
                      ).fetchone()
    if hb is None or now - hb["last_seen"] > dt.timedelta(minutes=limit):
        problems.append(f"job worker has not reported in the last {limit} minutes")
    dead = conn.execute("select count(*) from archive.processing_jobs where status = 'dead'").fetchone()["count"]
    if dead:
        problems.append(f"{dead} job(s) failed permanently (see Admin → Processing)")
    if s.get("drive_folder_id"):
        last = s.get("last_collect_at")
        if not last or now - dt.datetime.fromisoformat(last) > dt.timedelta(hours=interval * 2 + 1):
            problems.append("Google Drive has not been checked recently")
        res = s.get("last_collect_result") or {}
        if isinstance(res, dict) and res.get("error"):
            problems.append(f"last Drive check failed: {res['error']}")
    failed = conn.execute("""select count(*) from archive.imports where status in ('failed', 'needs_attention')
                             and created_at > now() - interval '3 days'""").fetchone()["count"]
    if failed:
        problems.append(f"{failed} import(s) failed or need attention in the last 3 days")
    last_backup = conn.execute("""select finished_at from archive.backups where status = 'succeeded'
                                  order by finished_at desc limit 1""").fetchone()
    if last_backup is None or now - last_backup["finished_at"] > dt.timedelta(days=2):
        problems.append("no successful database backup in the last 2 days")
    try:
        storage.list("public", "manifest/")
    except Exception as e:  # noqa: BLE001
        problems.append(f"object storage unreachable: {e}")
    return {"ok": not problems, "checked_at": now.isoformat(), "problems": problems}


def ping(url: str | None, result: dict) -> None:
    if not url:
        return
    target = url if result["ok"] else url.rstrip("/") + "/fail"
    if not target.startswith("https://"):
        raise ValueError("SFE_HEALTHCHECK_URL must be https")
    req = urllib.request.Request(target, data=json.dumps(result).encode(), method="POST")  # noqa: S310
    with urllib.request.urlopen(req, timeout=15):  # noqa: S310 - https enforced above
        pass


def measure_storage(conn, storage, now: dt.datetime | None = None) -> dict | None:
    """Record bucket usage for the admin overview, at most once every 20 hours."""
    now = now or dt.datetime.now(dt.UTC)
    prev = get_settings(conn).get("storage_usage") or {}
    if prev.get("at") and now - dt.datetime.fromisoformat(prev["at"]) < dt.timedelta(hours=20):
        return None
    usage = {"at": now.isoformat()}
    for bucket in ("private", "public"):
        objects, size = storage.usage(bucket)
        usage[bucket] = {"objects": objects, "bytes": size}
    conn.execute("""insert into archive.project_settings (key, value, description) values ('storage_usage', %s,
                    'Object storage usage (measured daily by the worker).')
                    on conflict (key) do update set value = excluded.value""", (jsonb(usage),))
    return usage


def run(conn, settings, storage) -> dict:
    from .notifications import notify

    result = check(conn, storage)
    try:
        measure_storage(conn, storage)
    except Exception as e:  # noqa: BLE001 - usage is informational
        result["problems"].append(f"could not measure storage: {e}")
    ping(settings.healthcheck_url, result)
    if not result["ok"]:
        today = dt.date.today().isoformat()
        prev = get_settings(conn).get("last_health_alert")
        signature = f"{today}:{sorted(result['problems'])}"
        if prev != signature:  # alert at most once per day per distinct problem set
            notify(conn, settings, "failure", "SAME.FACE.EVERYDAY: attention needed",
                   "The archive engine found problems:\n\n" + "\n".join(f"- {p}" for p in result["problems"]))
            conn.execute("""insert into archive.project_settings (key, value) values ('last_health_alert', %s)
                            on conflict (key) do update set value = excluded.value""", (jsonb(signature),))
    return result
