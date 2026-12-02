"""Operational commands: Drive collection, local inbox, health, notifications, backups."""
from __future__ import annotations

import argparse
import datetime as dt
import json
import shutil
from pathlib import Path


def cmd_collect(args) -> int:
    from .collectors.jobs import run_collect
    from .commands import _ctx, _load_handlers

    _load_handlers()
    ctx = _ctx("collector")
    if args.inbox:
        return _collect_inbox(ctx, Path(args.inbox))
    print(json.dumps(run_collect(ctx.conn, ctx.settings, ctx.storage, force=args.force), indent=2, default=str))
    return 0


def _collect_inbox(ctx, inbox: Path) -> int:
    """Import every ZIP/folder dropped into a local inbox directory, then move it to inbox/processed."""
    from .importers.db_import import import_export

    done = inbox / "processed"
    done.mkdir(parents=True, exist_ok=True)
    for item in sorted(inbox.iterdir()):
        if item.name in ("processed", "failed") or item.name.startswith("."):
            continue
        out = import_export(ctx.conn, ctx.storage, item, source="upload", source_name=item.name)
        target = (done if out.status in ("completed", "duplicate") else inbox / "failed") / item.name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.move(str(item), target)
        print(f"{item.name}: {out.status}")
    return 0


def cmd_health(args) -> int:
    from . import health
    from .commands import _ctx

    ctx = _ctx("health")
    result = health.run(ctx.conn, ctx.settings, ctx.storage) if not args.no_ping else health.check(ctx.conn,
                                                                                                  ctx.storage)
    print(json.dumps(result, indent=2))
    return 0 if result["ok"] else 1


def tick(ctx, *, budget_minutes: float, force_collect: bool = False, backup_after_hours: float = 20.0,
         collect: bool = True) -> dict:
    """One scheduled run (GitHub Actions / cron mode): collect, work, back up, check health.

    Every step is recorded and errors in one step don't stop the others; the run fails only if
    a step failed. Jobs left over when the budget runs out stay queued for the next run.
    """
    import time

    from . import __version__, health
    from .jobs import drain, heartbeat

    deadline = time.monotonic() + budget_minutes * 60
    worker = ctx.settings.worker_name
    out: dict = {"worker": worker, "steps": {}}
    import os
    hb_info = {"mode": "tick", "max_minutes": int(os.environ.get("SFE_HEARTBEAT_MAX_MINUTES", "10"))}
    heartbeat(ctx.conn, worker, __version__, hb_info)

    def step(name, fn):
        try:
            out["steps"][name] = {"ok": True, "result": fn()}
        except Exception as e:  # noqa: BLE001 — reported, and the run exits non-zero
            import psycopg
            if ctx.conn.info.transaction_status != psycopg.pq.TransactionStatus.IDLE:
                ctx.conn.rollback()
            out["steps"][name] = {"ok": False, "error": f"{type(e).__name__}: {e}"}

    if collect:
        from .collectors.jobs import run_collect
        step("collect", lambda: run_collect(ctx.conn, ctx.settings, ctx.storage, force=force_collect))
        import os
        if os.environ.get("GOOGLE_APPLICATION_CREDENTIALS") or getattr(ctx.settings, "drive_credentials_file", None):
            from .collectors.jobs import make_client
            # Proves Google sign-in works even before a Drive folder is configured.
            step("drive_auth", lambda: {"ok": bool(make_client(ctx.settings).whoami())})
    # leave ~4 minutes for backup + health at the end
    step("jobs", lambda: {"processed": drain(ctx, worker, deadline=deadline - 240)})
    heartbeat(ctx.conn, worker, __version__, hb_info)

    def maybe_backup():
        row = ctx.conn.execute("""select max(finished_at) as t, now() as now from archive.backups
                                  where kind = 'database' and status = 'succeeded'""").fetchone()
        last = row["t"]
        if last and row["now"] - last < dt.timedelta(hours=backup_after_hours):
            return {"skipped": "a backup succeeded recently", "last": str(last)}
        from .backup import run_backup
        return run_backup(ctx.conn, ctx.settings, ctx.storage)

    step("backup", maybe_backup)
    step("health", lambda: health.run(ctx.conn, ctx.settings, ctx.storage))
    out["remaining"] = ctx.conn.execute(
        """select count(*) as n from archive.processing_jobs
           where (status = 'queued' and run_after <= now() + interval '2 minutes')
              or (status = 'running' and locked_until < now())""").fetchone()["n"]
    out["ok"] = all(s["ok"] for s in out["steps"].values())
    return out


def cmd_tick(args) -> int:
    from .commands import _ctx, _load_handlers

    _load_handlers()
    ctx = _ctx("tick")
    out = tick(ctx, budget_minutes=args.budget_minutes, force_collect=args.force_collect,
               collect=not args.no_collect)
    if args.summary:
        # Public CI logs: step outcomes and counts only, never captions, keys or file names.
        for name, st in out["steps"].items():
            print(f"{name}: {'ok' if st['ok'] else 'FAILED - ' + st['error'].splitlines()[0][:300]}")
        print(f"jobs processed: {out['steps'].get('jobs', {}).get('result', {}).get('processed', 0)}, "
              f"still queued: {out['remaining']}")
    else:
        print(json.dumps(out, indent=2, default=str))
    return 0 if out["ok"] else 1


def cmd_notify_test(args) -> int:
    from .commands import _ctx
    from .notifications import notify

    ctx = _ctx("cli")
    print(json.dumps(notify(ctx.conn, ctx.settings, "import", "SAME.FACE.EVERYDAY: test notification",
                            "Notifications are working."), indent=2))
    return 0


def register(sub: argparse._SubParsersAction) -> None:
    c = sub.add_parser("collect", help="Check Google Drive (or a local inbox) for new exports and import them")
    c.add_argument("--force", action="store_true", help="ignore the polling interval")
    c.add_argument("--inbox", help="import from a local folder instead of Google Drive")
    c.set_defaults(func=cmd_collect)

    h = sub.add_parser("health", help="Run health checks and ping the heartbeat URL")
    h.add_argument("--no-ping", action="store_true")
    h.set_defaults(func=cmd_health)

    t = sub.add_parser("tick", help="One scheduled run: collect, process jobs, daily backup, health")
    t.add_argument("--budget-minutes", type=float, default=12.0)
    t.add_argument("--force-collect", action="store_true", help="check Drive even if the interval hasn't passed")
    t.add_argument("--no-collect", action="store_true")
    t.add_argument("--summary", action="store_true", help="print only step outcomes (for public CI logs)")
    t.set_defaults(func=cmd_tick)

    n = sub.add_parser("notify-test", help="Send a test notification to the configured channels")
    n.set_defaults(func=cmd_notify_test)

    try:
        from .backup import register as register_backup
        register_backup(sub)
    except ModuleNotFoundError as e:
        if e.name != "sfe.backup":
            raise
