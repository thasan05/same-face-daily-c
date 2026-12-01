"""Human-readable import/inspection reports (Markdown), safe to e-mail.

Reports never include device identifiers or coordinates; captions are public on
Instagram already and are included where they explain a warning.
"""
from __future__ import annotations

from ..importers.analysis import ImportPlan, summarize


def render_markdown(plan: ImportPlan, title: str = "Export inspection") -> str:
    s = summarize(plan)
    caption_by_key = {p.record.media_key: p.record.caption for p in plan.photos}
    lines = [
        f"# {title}",
        "",
        f"- Adapter: **{s['adapter']}** ({s['source']})",
        f"- Account: {s['account']}",
        f"- Generated: {s['generated_at']}",
        f"- Coverage: {s['coverage'][0]} → {s['coverage'][1]} "
        f"({'full history' if s['full_history'] else 'partial window'})",
        f"- Timestamp display offset: {s['display_utc_offset_minutes']} min from UTC",
        f"- Integrity: {'OK' if not s['integrity_problems'] else '; '.join(s['integrity_problems'])}",
        "",
        "## Counts",
        "",
        "| Item | Value |",
        "|---|---|",
        f"| Media files | {s['media_files']} |",
        f"| Post records | {s['post_records']} |",
        f"| Photographs | {s['photos']} |",
        f"| Skipped media | {len(s['skipped'])} |",
        f"| Not part of posts | {len(s['unreferenced_media'])} |",
        f"| Day range | {s['day_range'][0]}–{s['day_range'][1]} |",
        f"| Verified automatically | {s['verification'].get('verified', 0)} |",
        f"| Needs review | {s['verification'].get('needs_review', 0)} |",
        f"| Exact duplicates | {len(s['exact_duplicates'])} |",
        f"| Photos with EXIF / GPS / capture time | {s['exif']['with_exif']} / {s['exif']['with_gps']} / "
        f"{s['exif']['with_capture_time']} |",
        "",
        "## Caption parsing",
        "",
        "| Status | Count |", "|---|---|",
        *[f"| {k} | {v} |" for k, v in sorted(s["parse_status"].items())],
        "",
        "| Rule | Count |", "|---|---|",
        *[f"| {k} | {v} |" for k, v in sorted(s["parse_rule"].items(), key=lambda kv: str(kv[0]))],
        "",
        "## Chronology warnings",
        "",
    ]
    if not s["warnings"]:
        lines.append("None.")
    for w in s["warnings"]:
        day = f" (Day {w['day']})" if w["day"] else ""
        lines.append(f"- **{w['kind']}**{day}: {w['message']}")
        for pid in w["photos"]:
            lines.append(f"  - `{pid}` — “{caption_by_key.get(pid)}”")
        if w["suggestion"]:
            sg = w["suggestion"]
            lines.append(f"  - Suggestion (not applied): {sg['action']} → **{sg['value']}**. {sg['reason']}")
    if s["notes"]:
        lines += ["", "## Notes", "", *[f"- {n}" for n in s["notes"]]]
    return "\n".join(lines) + "\n"
