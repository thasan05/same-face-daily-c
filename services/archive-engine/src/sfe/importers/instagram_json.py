"""Adapter for Instagram's JSON export (EXPERIMENTAL: not yet seen for this account).

The owner's monthly transfer is HTML. This adapter exists so that a switch to JSON, or a
manual JSON export, imports without code changes. It follows the publicly documented
shape of Meta's JSON exports:

    your_instagram_activity/media/posts_1.json     (older exports: content/posts_1.json)
    [
      {"media": [{"uri": "media/posts/202611/123.jpg", "creation_timestamp": 1763716920,
                  "title": "Day 326, November 22."}],
       "title": "...", "creation_timestamp": ...}     # outer title only on carousels
    ]

Timestamps are Unix seconds (true UTC), so no display offset has to be derived.
Meta writes UTF-8 text as Latin-1 escaped bytes ("ð\u009f\u0098\u0082"); this is repaired.
The first real JSON export must be checked with `sfe inspect` before relying on it.
"""
from __future__ import annotations

import datetime as dt
import json
import posixpath
import re

from .model import ExportFormatError, ExportManifest, SourceRecord
from .source import ExportSource

ADAPTER = "instagram-json"
ADAPTER_VERSION = 1
POSTS_RX = re.compile(r"(^|/)(your_instagram_activity/(media|content)|content)/posts(_\d+)?\.json$")


def fix_meta_text(s: str | None) -> str | None:
    if s is None:
        return None
    try:
        return s.encode("latin-1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return s


def _ts(v) -> dt.datetime | None:
    if v in (None, 0, ""):
        return None
    return dt.datetime.fromtimestamp(int(v), tz=dt.UTC)


def _account_dir(posts_path: str) -> str:
    parts = posts_path.split("/")
    idx = max(i for i, p in enumerate(parts) if p in ("your_instagram_activity", "content"))
    if parts[idx] == "content" and idx > 0 and parts[idx - 1] == "your_instagram_activity":
        idx -= 1
    return "/".join(parts[:idx])


def read_export(src: ExportSource) -> ExportManifest:
    posts_files = sorted(f for f in src.files() if POSTS_RX.search(f))
    if not posts_files:
        raise ExportFormatError("no posts_N.json found")
    account_dirs = {_account_dir(f) for f in posts_files}
    if len(account_dirs) != 1:
        raise ExportFormatError(f"more than one account export in archive: {sorted(account_dirs)}")
    account_dir = account_dirs.pop()
    notes = ["JSON adapter is experimental: verify the first JSON import with `sfe inspect`."]
    records: list[SourceRecord] = []
    seen: set[str] = set()
    for name in posts_files:
        try:
            data = json.loads(src.read(name))
        except json.JSONDecodeError as e:
            raise ExportFormatError(f"{name}: invalid JSON ({e})") from e
        if isinstance(data, dict):
            data = next((v for v in data.values() if isinstance(v, list)), [])
        if not isinstance(data, list):
            raise ExportFormatError(f"{name}: unexpected top-level structure")
        for post in data:
            media = post.get("media") or []
            outer_title = fix_meta_text(post.get("title"))
            for idx, m in enumerate(media):
                uri = m.get("uri")
                if not uri:
                    continue
                path = posixpath.normpath(posixpath.join(account_dir, uri)) if account_dir else uri
                if path in seen:
                    continue
                seen.add(path)
                caption = outer_title if (outer_title and len(media) > 1) else fix_meta_text(m.get("title"))
                ts = m.get("creation_timestamp") or post.get("creation_timestamp")
                ext = posixpath.splitext(path)[1].lower()
                records.append(SourceRecord(
                    media_key=posixpath.splitext(posixpath.basename(path))[0],
                    media_path=path, caption=caption or None,
                    published_at=_ts(ts), published_text=str(ts) if ts else None,
                    record_index=len(records), carousel_index=idx, carousel_size=len(media),
                    media_kind="image" if ext in {".jpg", ".jpeg", ".png", ".webp", ".heic"}
                    else "video" if ext in {".mp4", ".mov"} else "other",
                ))
    missing = [r.media_path for r in records if not src.exists(r.media_path)]
    for p in missing:
        notes.append(f"referenced media missing from export: {p}")
    records = [r for r in records if src.exists(r.media_path)]
    media_prefix = (account_dir + "/media/") if account_dir else "media/"
    media_files = sorted(f for f in src.files() if f.startswith(media_prefix))
    referenced = {r.media_path for r in records}
    return ExportManifest(
        adapter=ADAPTER, adapter_version=ADAPTER_VERSION, account=None, account_dir=account_dir,
        generated_at=None, coverage_from=None, coverage_to=None,
        display_utc_offset_minutes=0, offset_evidence=["JSON timestamps are Unix seconds (UTC)"],
        records=records, media_files=media_files,
        unreferenced_media={m: "unreferenced" for m in media_files if m not in referenced}, notes=notes,
    )
