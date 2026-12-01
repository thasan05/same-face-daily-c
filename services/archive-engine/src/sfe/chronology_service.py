"""Re-run chronology over the whole archive and reconcile warnings in the database.

Runs after every import and after every manual correction. Imports never write
corrections, and this function never changes day numbers or dates: it only recomputes
`photos.verification` and opens/updates/obsoletes warnings.
"""
from __future__ import annotations

import datetime as dt

import psycopg

from .chronology import ChronoInput, analyze
from .db import jsonb, project_calendar

MANAGED_KINDS = ("unparsed_caption", "duplicate_day", "duplicate_date", "missing_day", "date_mismatch")


def reanalyze(conn: psycopg.Connection, import_id: str | None = None) -> dict:
    start, tz = project_calendar(conn)
    rows = conn.execute("""
        select c.id::text as id,
               coalesce(c.override_day_number, c.parsed_day_number) as day_number,
               coalesce(c.override_capture_date, c.parsed_capture_date) as capture_date,
               c.published_at, c.parsing_status, c.owner_verified, c.visibility,
               c.override_day_number is not null and c.override_capture_date is not null as fully_overridden
        from archive.photo_chronology c
    """).fetchall()
    items = [
        ChronoInput(
            photo_id=r["id"], day_number=r["day_number"], capture_date=r["capture_date"],
            published_at=r["published_at"],
            parse_status="parsed" if r["fully_overridden"] else (r["parsing_status"] or "no_caption"),
            owner_verified=r["owner_verified"], hidden=r["visibility"] == "hidden",
        )
        for r in rows
    ]
    result = analyze(items, start, tz)

    changed = 0
    for pid, status in result.verification.items():
        reasons = result.reasons.get(pid, [])
        cur = conn.execute(
            """update archive.photos set verification = %s, verification_reasons = %s
               where id = %s and (verification <> %s or verification_reasons <> %s)""",
            (status, reasons, pid, status, reasons))
        changed += cur.rowcount

    seen_keys: set[str] = set()
    opened = 0
    for w in result.warnings:
        seen_keys.add(w.key)
        cur = conn.execute("""
            insert into archive.chronology_warnings
              (key, kind, day_number, photo_ids, message, details, suggestion, first_import_id, last_import_id)
            values (%s, %s, %s, %s::uuid[], %s, %s, %s, %s, %s)
            on conflict (key) do update set
              message = excluded.message, details = excluded.details, suggestion = excluded.suggestion,
              photo_ids = excluded.photo_ids,
              last_import_id = coalesce(excluded.last_import_id, archive.chronology_warnings.last_import_id),
              status = case when archive.chronology_warnings.status = 'obsolete' then 'open'
                            else archive.chronology_warnings.status end,
              resolved_at = case when archive.chronology_warnings.status = 'obsolete' then null
                                 else archive.chronology_warnings.resolved_at end
            returning (xmax = 0) as inserted
        """, (w.key, w.kind, w.day_number, list(w.photo_ids), w.message, jsonb(w.details),
              jsonb(w.suggestion) if w.suggestion else None, import_id, import_id)).fetchone()
        opened += int(bool(cur and cur["inserted"]))

    obsolete = conn.execute("""
        update archive.chronology_warnings
           set status = 'obsolete', resolved_at = now(), resolved_by = 'system',
               resolution = 'Condition no longer present after re-analysis.'
         where status = 'open' and kind = any(%s) and not (key = any(%s))
    """, (list(MANAGED_KINDS), list(seen_keys))).rowcount

    return {"photos": len(items), "verification_changed": changed, "warnings_new": opened,
            "warnings_obsoleted": obsolete, "missing_days": result.missing_days, "max_day": result.max_day,
            "analysed_at": dt.datetime.now(dt.UTC).isoformat()}
