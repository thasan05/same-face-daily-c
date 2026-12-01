"""Operational commands: Drive collection, local inbox, health, notifications, backups."""
from __future__ import annotations

import argparse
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

    n = sub.add_parser("notify-test", help="Send a test notification to the configured channels")
    n.set_defaults(func=cmd_notify_test)

    try:
        from .backup import register as register_backup
        register_backup(sub)
    except ModuleNotFoundError as e:
        if e.name != "sfe.backup":
            raise
