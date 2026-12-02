"""Database-backed commands. Registered lazily so `sfe inspect` works without a database."""
from __future__ import annotations

import argparse
import json
import logging
import secrets
import sys
from pathlib import Path

from . import __version__

log = logging.getLogger(__name__)


def _ctx(actor: str = "worker"):
    from . import storage as storage_mod
    from .config import Settings
    from .db import connect
    from .jobs import JobContext

    s = Settings.from_env()
    conn = connect(s.require_db(), actor=actor)
    return JobContext(conn=conn, settings=s, storage=storage_mod.from_settings(s))


def _load_handlers() -> None:
    from . import handlers  # noqa: F401
    for mod in ("sfe.vision.jobs", "sfe.collectors.jobs", "sfe.notifications.jobs", "sfe.backup"):
        try:
            __import__(mod)
        except ModuleNotFoundError as e:
            if not (e.name and mod.startswith(e.name)):
                raise


def cmd_migrate(args) -> int:
    from .config import Settings
    from .db.migrate import migrate

    applied = migrate(Settings.from_env().require_db(), Path(args.dir) if args.dir else None)
    print("applied: " + (", ".join(applied) if applied else "nothing (up to date)"))
    return 0


def cmd_create_login(args) -> int:
    """Create (or reset) a LOGIN user that belongs to one of the sfe_* roles."""
    import psycopg
    from psycopg import sql

    from .config import Settings

    if args.role not in ("sfe_worker", "sfe_admin_web", "sfe_public_web"):
        raise SystemExit("role must be sfe_worker, sfe_admin_web or sfe_public_web")
    import os
    password = os.environ.get(args.password_env) if args.password_env else None
    if args.password_env and not password:
        raise SystemExit(f"environment variable {args.password_env} is empty")
    generated = password is None
    password = password or secrets.token_urlsafe(32)
    with psycopg.connect(Settings.from_env().require_db(), autocommit=True) as conn:
        exists = conn.execute("select 1 from pg_roles where rolname = %s", (args.user,)).fetchone()
        verb = "alter" if exists else "create"
        conn.execute(sql.SQL(verb + " role {} with login password {} in role {}" if verb == "create"
                             else "alter role {} with login password {}").format(
            sql.Identifier(args.user), sql.Literal(password),
            *([sql.Identifier(args.role)] if verb == "create" else [])))
        if exists:
            conn.execute(sql.SQL("grant {} to {}").format(sql.Identifier(args.role), sql.Identifier(args.user)))
    if generated:
        print(f"user {args.user} ({args.role}) password: {password}")
        print("Store it in the service's secret settings now; it is not shown again.")
    else:
        print(f"user {args.user} ({args.role}) ready (password from ${args.password_env})")
    return 0


def cmd_create_admin(args) -> int:
    import getpass
    import os

    from .config import Settings
    from .db import connect
    from .security import hash_password
    pw = args.password or (os.environ.get(args.password_env) if args.password_env else None) \
        or getpass.getpass("New admin password (min 12 chars): ")
    if len(pw) < 12:
        raise SystemExit("password must be at least 12 characters")
    with connect(Settings.from_env().require_db(), actor="cli") as conn:
        conn.execute("""insert into archive.admin_users (email, password_hash) values (lower(%s), %s)
                        on conflict (email) do update set password_hash = excluded.password_hash,
                        failed_logins = 0, locked_until = null""", (args.email, hash_password(pw)))
        conn.commit()
    print(f"admin user {args.email.lower()} saved")
    return 0


def cmd_import(args) -> int:
    from .importers.db_import import import_export

    ctx = _ctx("cli")
    out = import_export(ctx.conn, ctx.storage, args.path, source="local")
    print(json.dumps(out.__dict__, indent=2, default=str))
    if args.process:
        _load_handlers()
        from .jobs import drain
        n = drain(ctx, ctx.settings.worker_name)
        print(f"processed {n} job(s)")
    return 0 if out.status in ("completed", "duplicate") else 2


def cmd_work(args) -> int:
    _load_handlers()
    from .jobs import drain, heartbeat, listen_forever

    ctx = _ctx("worker")
    worker = ctx.settings.worker_name
    if args.once:
        heartbeat(ctx.conn, worker, __version__, {"mode": "once"})
        n = drain(ctx, worker, max_jobs=args.max_jobs, kinds=args.kind or None)
        print(f"processed {n} job(s)")
        return 0
    from .db import connect
    listen = connect(ctx.settings.require_db(), autocommit=True)
    listen_forever(ctx, listen, worker, __version__)
    return 0


def cmd_enqueue(args) -> int:
    from .jobs import enqueue

    ctx = _ctx("cli")
    with ctx.conn.transaction():
        jid = enqueue(ctx.conn, args.kind, json.loads(args.payload or "{}"),
                      dedupe_key=args.dedupe_key, created_by="cli")
    print(f"job {jid if jid else '(already queued)'}")
    return 0


def cmd_reanalyze(args) -> int:
    from .chronology_service import reanalyze

    ctx = _ctx("cli")
    with ctx.conn.transaction():
        print(json.dumps(reanalyze(ctx.conn), indent=2, default=str))
    return 0


def cmd_status(args) -> int:
    ctx = _ctx("cli")
    c = ctx.conn
    out = {
        "stats": c.execute("select * from public_api.stats").fetchone(),
        "verification": c.execute("select verification, count(*) from archive.photos group by 1").fetchall(),
        "open_warnings": c.execute("select kind, count(*) from archive.chronology_warnings "
                                   "where status = 'open' group by 1").fetchall(),
        "jobs": c.execute("select status, count(*) from archive.processing_jobs group by 1").fetchall(),
        "last_import": c.execute("select id, status, source_name, finished_at, counts from archive.imports "
                                 "order by created_at desc limit 1").fetchone(),
    }
    print(json.dumps(out, indent=2, default=str))
    return 0


def register(sub: argparse._SubParsersAction) -> None:
    db = sub.add_parser("db", help="Database administration")
    dbs = db.add_subparsers(dest="db_command", required=True)
    m = dbs.add_parser("migrate", help="Apply pending migrations")
    m.add_argument("--dir")
    m.set_defaults(func=cmd_migrate)
    cl = dbs.add_parser("create-login", help="Create a login user for a service role")
    cl.add_argument("role")
    cl.add_argument("user")
    cl.add_argument("--password-env", help="read the password from this environment variable (never printed)")
    cl.set_defaults(func=cmd_create_login)

    a = sub.add_parser("admin", help="Admin dashboard users")
    asub = a.add_subparsers(dest="admin_command", required=True)
    au = asub.add_parser("set-user", help="Create an admin user or reset a password")
    au.add_argument("email")
    au.add_argument("--password", help="(non-interactive; avoid on shared machines)")
    au.add_argument("--password-env", help="read the password from this environment variable")
    au.set_defaults(func=cmd_create_admin)

    i = sub.add_parser("import", help="Import a local export ZIP or folder")
    i.add_argument("path")
    i.add_argument("--process", action="store_true", help="also run the resulting jobs now")
    i.set_defaults(func=cmd_import)

    w = sub.add_parser("work", help="Run queued jobs (service mode listens forever)")
    w.add_argument("--once", action="store_true")
    w.add_argument("--max-jobs", type=int)
    w.add_argument("--kind", action="append")
    w.set_defaults(func=cmd_work)

    e = sub.add_parser("enqueue", help="Queue a job by kind")
    e.add_argument("kind")
    e.add_argument("--payload")
    e.add_argument("--dedupe-key")
    e.set_defaults(func=cmd_enqueue)

    r = sub.add_parser("reanalyze", help="Recompute chronology verification and warnings")
    r.set_defaults(func=cmd_reanalyze)

    st = sub.add_parser("status", help="Print archive status")
    st.set_defaults(func=cmd_status)

    from .extra_commands import register as register_extra  # Drive, backups, health (later milestones)
    register_extra(sub)


if __name__ == "__main__":  # pragma: no cover
    sys.exit(1)
