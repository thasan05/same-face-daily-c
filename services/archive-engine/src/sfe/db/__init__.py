"""PostgreSQL access (psycopg 3). All SQL is parameterised."""
from __future__ import annotations

import datetime as dt
import json
from contextlib import contextmanager
from zoneinfo import ZoneInfo

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb


def connect(url: str, *, actor: str = "worker", **_ignored) -> psycopg.Connection:
    """Autocommit connection: every `with conn.transaction():` block is a real transaction
    (in psycopg 3, non-autocommit connections turn those blocks into savepoints)."""
    conn = psycopg.connect(url, autocommit=True, row_factory=dict_row, application_name="sfe-archive-engine")
    conn.execute("select set_config('sfe.actor', %s, false)", (actor,))
    conn.execute("set timezone = 'UTC'")
    return conn


@contextmanager
def transaction(conn: psycopg.Connection):
    with conn.transaction():
        yield conn


def jsonb(value) -> Jsonb:
    return Jsonb(value, dumps=lambda v: json.dumps(v, default=str, ensure_ascii=False))


def get_settings(conn: psycopg.Connection) -> dict:
    rows = conn.execute("select key, value from archive.project_settings").fetchall()
    return {r["key"]: r["value"] for r in rows}


def project_calendar(conn: psycopg.Connection) -> tuple[dt.date, ZoneInfo]:
    s = get_settings(conn)
    return dt.date.fromisoformat(s["start_date"]), ZoneInfo(s["timezone"])
