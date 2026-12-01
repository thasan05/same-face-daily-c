"""Notification job handlers."""
from __future__ import annotations

import os

from ..jobs import JobContext, handler
from . import notify


def admin_url(path: str = "") -> str:
    base = os.environ.get("SFE_ADMIN_URL", "").rstrip("/")
    return f"{base}{path}" if base else "(admin dashboard)"


def import_message(conn, import_id: str) -> tuple[str, str, str]:
    imp = conn.execute("select * from archive.imports where id = %s", (import_id,)).fetchone()
    if imp is None:
        raise LookupError(import_id)
    counts = imp["counts"] or {}
    open_w = conn.execute("""select kind, day_number, message from archive.chronology_warnings
                             where status = 'open' order by day_number nulls last, id limit 15""").fetchall()
    n_open = conn.execute("select count(*) from archive.chronology_warnings where status = 'open'"
                          ).fetchone()["count"]
    stats = conn.execute("select * from public_api.stats").fetchone()
    if imp["status"] == "completed":
        event = "review" if n_open else "import"
        subject = (f"SAME.FACE.EVERYDAY: {counts.get('new', 0)} new photograph(s) imported"
                   + (f", {n_open} item(s) need review" if n_open else ""))
    elif imp["status"] == "duplicate":
        event, subject = "import", "SAME.FACE.EVERYDAY: export already imported (no changes)"
    else:
        event, subject = "failure", f"SAME.FACE.EVERYDAY: import {imp['status'].replace('_', ' ')}"
    lines = [
        f"Export: {imp['source_name']} ({imp['source']})",
        f"Status: {imp['status']}",
    ]
    if imp["error"]:
        lines.append(f"Problem: {imp['error']}")
    if counts:
        lines += [f"New photographs: {counts.get('new', 0)}",
                  f"Already archived: {counts.get('unchanged', 0)}",
                  f"Edited captions: {counts.get('caption_changes', 0)}",
                  f"Identity conflicts: {counts.get('identity_conflicts', 0)}"]
    lines += ["", f"Archive: {stats['total_photographs']} public photographs, latest Day "
                  f"{stats['latest_day_number']}, today is Day {stats['current_day_number']}."]
    if open_w:
        lines += ["", f"Needs review ({n_open}):"] + [f"- {w['message']}" for w in open_w]
        lines += ["", f"Review: {admin_url('/admin/review')}"]
    lines += ["", f"Full report: {admin_url('/admin/imports/' + import_id)}"]
    return event, subject, "\n".join(lines)


@handler("notify_import")
def notify_import(ctx: JobContext, payload: dict) -> dict:
    event, subject, body = import_message(ctx.conn, payload["import_id"])
    return notify(ctx.conn, ctx.settings, event, subject, body)


@handler("notify_test")
def notify_test(ctx: JobContext, payload: dict) -> dict:
    return notify(ctx.conn, ctx.settings, "import", "SAME.FACE.EVERYDAY: test notification",
                  "This is a test message from the archive engine. Notifications are working.")
