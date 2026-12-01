"""Apply database/migrations/*.sql in order, exactly once each, with checksums.

Each migration runs in its own transaction. A changed checksum on an applied migration is
an error: migrations are append-only history; fix forward with a new file.
"""
from __future__ import annotations

import hashlib
import logging
from pathlib import Path

import psycopg

log = logging.getLogger(__name__)


def default_dir() -> Path:
    here = Path(__file__).resolve()
    for parent in here.parents:
        candidate = parent / "database" / "migrations"
        if candidate.is_dir():
            return candidate
    raise FileNotFoundError("database/migrations not found; pass --dir")


def migrate(url: str, directory: Path | None = None) -> list[str]:
    directory = directory or default_dir()
    files = sorted(directory.glob("[0-9][0-9][0-9][0-9]_*.sql"))
    applied_now: list[str] = []
    with psycopg.connect(url, autocommit=True) as conn:
        # Migration history lives inside the archive schema, so a schema-level backup includes it.
        conn.execute("create schema if not exists archive")
        conn.execute("""
            create table if not exists archive.schema_migrations (
              version text primary key, checksum text not null, applied_at timestamptz not null default now())
        """)
        legacy = conn.execute("select to_regclass('public.sfe_schema_migrations') is not null").fetchone()[0]
        if legacy:  # early installs kept the history in public
            conn.execute("""insert into archive.schema_migrations select * from public.sfe_schema_migrations
                            on conflict (version) do nothing""")
            conn.execute("drop table public.sfe_schema_migrations")
        done = {r[0]: r[1] for r in conn.execute("select version, checksum from archive.schema_migrations")}
        for f in files:
            sql = f.read_text()
            checksum = hashlib.sha256(sql.encode()).hexdigest()
            if f.name in done:
                if done[f.name] != checksum:
                    raise RuntimeError(f"migration {f.name} was modified after being applied")
                continue
            log.info("applying migration %s", f.name)
            with conn.transaction():
                conn.execute(sql)
                conn.execute("insert into archive.schema_migrations (version, checksum) values (%s, %s)",
                             (f.name, checksum))
            applied_now.append(f.name)
    return applied_now
