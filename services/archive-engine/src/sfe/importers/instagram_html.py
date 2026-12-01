"""Adapter for Instagram's HTML "Download your information" export.

Observed layout (November 2026):

    meta-<timestamp>/instagram-<account>-<date>-<random>/
        your_instagram_activity/media/posts.html     verbose table per post
        your_instagram_activity/media/posts_1.html   compact block per post
        your_instagram_activity/media/{stories,profile_photos,other_content,
                                       recently_deleted_content}.html
        media/posts/[YYYYMM/]<media_key>.jpg

Both posts files describe the same posts; future exports may paginate as
posts_1.html, posts_2.html, ... Every posts*.html file is read and merged by media key.

Timestamps are rendered without a zone. The header pairs a machine-readable instant
(<time datetime="2026-11-23T06:02Z">) with its rendering ("22 November 2026 at 22:02
UTC" -- mislabelled), which reveals the display offset (UTC-8 in the November export).
The offset is derived for every export; if it cannot be derived the import stops.
"""
from __future__ import annotations

import datetime as dt
import posixpath
import re
from collections import OrderedDict

from lxml import html as lxml_html

from .model import ExportFormatError, ExportManifest, SourceRecord
from .source import ExportSource

ADAPTER = "instagram-html"
ADAPTER_VERSION = 1

ACTIVITY_DIR = "your_instagram_activity/media"
POSTS_RX = re.compile(r"(^|/)your_instagram_activity/media/posts(_\d+)?\.html$")
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp", ".heic"}
VIDEO_EXT = {".mp4", ".mov"}

# Only these keys from the verbose table are kept. Device IDs, coordinates and anything
# account-identifying are deliberately dropped here, at the edge.
SAFE_KEYS = {
    "Source type": "source_type",
    "Camera position": "camera_position",
    "Publish mode": "publish_mode",
    "Marked as AI generated": "marked_ai_generated",
}

_POST_TIME_FORMATS = ("%b %d, %Y %I:%M %p", "%b %d, %Y %H:%M", "%d %b %Y %I:%M %p", "%d %b %Y %H:%M")
_HEADER_TIME_FORMATS = ("%A %d %B %Y at %H:%M", "%d %B %Y at %H:%M", "%A, %B %d, %Y at %I:%M %p",
                        "%B %d, %Y at %I:%M %p")


def _parse_post_time(text: str) -> dt.datetime:
    text = re.sub(r"\s+", " ", text.strip())
    for fmt in _POST_TIME_FORMATS:
        try:
            return dt.datetime.strptime(text, fmt)
        except ValueError:
            continue
    raise ExportFormatError(f"unrecognised timestamp format: {text!r}")


def _parse_header_time(text: str) -> dt.datetime | None:
    text = re.sub(r"\s+", " ", text.strip())
    text = re.sub(r"\s*(UTC|GMT)$", "", text)
    for fmt in _HEADER_TIME_FORMATS:
        try:
            return dt.datetime.strptime(text, fmt)
        except ValueError:
            continue
    return None


def _find_account_dir(src: ExportSource) -> str:
    candidates = sorted({posixpath.dirname(posixpath.dirname(posixpath.dirname(f)))
                         for f in src.files() if POSTS_RX.search(f)})
    if not candidates:
        raise ExportFormatError("no your_instagram_activity/media/posts*.html found")
    if len(candidates) > 1:
        raise ExportFormatError(f"more than one account export in archive: {candidates}")
    return candidates[0]


def _join(base: str, rel: str) -> str:
    return posixpath.normpath(posixpath.join(base, rel)) if base else posixpath.normpath(rel)


def derive_display_offset(doc: lxml_html.HtmlElement) -> tuple[int | None, list[str], dict]:
    """Return (offset minutes, evidence, header info) from <time datetime=...> pairs."""
    offsets, evidence = [], []
    info: dict = {}
    times = doc.xpath("//header//time[@datetime]") or doc.xpath("//time[@datetime]")
    parsed_pairs = []
    for t in times:
        attr = t.get("datetime")
        try:
            instant = dt.datetime.fromisoformat(attr.replace("Z", "+00:00"))
        except ValueError:
            continue
        shown = _parse_header_time(t.text_content())
        if shown is None:
            continue
        minutes = round((shown - instant.replace(tzinfo=None)).total_seconds() / 60 / 15) * 15
        offsets.append(minutes)
        parsed_pairs.append(instant)
        evidence.append(f"{attr} rendered as {t.text_content().strip()!r} -> {minutes:+d} min")
    if parsed_pairs:
        info["generated_at"] = parsed_pairs[0].astimezone(dt.UTC)
        if len(parsed_pairs) >= 3:
            info["coverage_from"] = parsed_pairs[1].astimezone(dt.UTC)
            info["coverage_to"] = parsed_pairs[2].astimezone(dt.UTC)
    if not offsets:
        return None, evidence, info
    if len(set(offsets)) != 1:
        raise ExportFormatError(f"inconsistent display offsets in header: {sorted(set(offsets))}")
    return offsets[0], evidence, info


def _kv_table(table: lxml_html.HtmlElement) -> dict[str, str]:
    out: dict[str, str] = {}
    for tr in table.xpath("./tr|./tbody/tr"):
        tds = tr.xpath("./td")
        if len(tds) == 2:
            out[tds[0].text_content().strip()] = tds[1].text_content().strip()
        for td in tds:
            divs = td.xpath("./div")
            if len(divs) >= 2 and td.get("colspan") == "2":
                out[divs[0].text_content().strip()] = divs[1].text_content().strip()
    return out


def _media_kind(path: str) -> str:
    ext = posixpath.splitext(path)[1].lower()
    return "image" if ext in IMAGE_EXT else "video" if ext in VIDEO_EXT else "other"


def _media_refs(block: lxml_html.HtmlElement) -> list[str]:
    refs: list[str] = []
    for el in block.xpath(".//a[@href]|.//img[@src]|.//video[@src]|.//source[@src]"):
        ref = el.get("href") or el.get("src")
        if ref and ref.startswith("media/") and ref not in refs:
            refs.append(ref)
    return refs


def _parse_compact(doc: lxml_html.HtmlElement) -> list[dict]:
    """posts_N.html: <div class="pam ..."> blocks with an <h2> caption."""
    out = []
    for block in doc.xpath('//main/div[contains(concat(" ", normalize-space(@class), " "), " pam ")]'):
        h2 = block.xpath("./h2")
        caption = h2[0].text_content() if h2 else None
        props = {}
        for td in block.xpath(".//td[@colspan='2']"):
            divs = td.xpath("./div")
            if len(divs) >= 2:
                props[divs[0].text_content().strip()] = divs[1].text_content().strip()
        stamp = block.xpath('./div[contains(@class, "_3-94")]') or block.xpath("./div[last()]")
        out.append({"caption": caption, "media": _media_refs(block),
                    "time": stamp[-1].text_content().strip() if stamp else None, "props": props})
    return out


def _parse_verbose(doc: lxml_html.HtmlElement) -> list[dict]:
    """posts.html: one outer <div> per post holding a key/value <table>."""
    out = []
    for block in doc.xpath("//main/div"):
        tables = block.xpath(".//table")
        if not tables:
            continue
        kv = _kv_table(tables[0])
        if "Media" not in kv and "Caption" not in kv:
            continue
        media_cell = tables[0].xpath("./tr[td[1][normalize-space()='Media']]/td[2]")
        caption = kv.get("Caption")
        if caption is None and media_cell:
            inner = media_cell[0].xpath("./div/div[not(table)]")
            caption = inner[0].text_content() if inner else None
        if caption is not None and not caption.strip():
            caption = None
        props = {}
        if media_cell:
            for td in media_cell[0].xpath(".//td[@colspan='2']"):
                divs = td.xpath("./div")
                if len(divs) >= 2:
                    props[divs[0].text_content().strip()] = divs[1].text_content().strip()
        stamp = block.xpath("./div[last()]")
        out.append({"caption": caption, "media": _media_refs(block),
                    "time": stamp[0].text_content().strip() if stamp else None,
                    "created": kv.get("Creation time"), "updated": kv.get("Update time"),
                    "props": {**props, **{k: v for k, v in kv.items() if k in SAFE_KEYS}}})
    return out


def read_export(src: ExportSource) -> ExportManifest:
    account_dir = _find_account_dir(src)
    act = _join(account_dir, ACTIVITY_DIR)
    posts_files = sorted(f for f in src.files() if POSTS_RX.search(f) and f.startswith(act))
    notes: list[str] = []

    offset: int | None = None
    evidence: list[str] = []
    header: dict = {}
    raw: list[tuple[str, dict]] = []
    for name in posts_files:
        doc = lxml_html.fromstring(src.read(name))
        off, ev, info = derive_display_offset(doc)
        evidence += [f"{posixpath.basename(name)}: {e}" for e in ev]
        if off is not None:
            if offset is not None and off != offset:
                raise ExportFormatError(f"display offset differs between files: {offset} vs {off}")
            offset = off
            header = header or info
        is_verbose = posixpath.basename(name) == "posts.html"
        blocks = _parse_verbose(doc) if is_verbose else _parse_compact(doc)
        if not blocks:
            notes.append(f"{posixpath.basename(name)} contained no post blocks")
        raw += [("verbose" if is_verbose else "compact", b) for b in blocks]

    if offset is None:
        raise ExportFormatError("could not derive the timestamp display offset from the export header")
    tz = dt.timezone(dt.timedelta(minutes=offset))

    def to_utc(text: str | None) -> dt.datetime | None:
        if not text:
            return None
        return _parse_post_time(text).replace(tzinfo=tz).astimezone(dt.UTC)

    # Merge compact + verbose observations by media path. Compact is primary.
    merged: OrderedDict[str, dict] = OrderedDict()
    for kind, b in sorted(raw, key=lambda kb: 0 if kb[0] == "compact" else 1):
        for idx, ref in enumerate(b["media"]):
            path = _join(account_dir, ref)
            entry = merged.setdefault(path, {"caption": b["caption"], "time": b["time"], "props": {},
                                             "carousel_index": idx, "carousel_size": len(b["media"]),
                                             "seen_in": []})
            entry["seen_in"].append(kind)
            if entry["caption"] != b["caption"] and b["caption"] is not None:
                if entry["caption"] is None:
                    entry["caption"] = b["caption"]
                else:
                    notes.append(f"caption differs between posts files for {ref}; using posts_N.html")
            for k in ("created", "updated"):
                if b.get(k):
                    entry[k] = b[k]
            for k, v in b["props"].items():
                if k in SAFE_KEYS:
                    entry["props"][SAFE_KEYS[k]] = v.lower() if k == "Source type" else v

    media_files = sorted(f for f in src.files() if f.startswith(_join(account_dir, "media") + "/"))
    records: list[SourceRecord] = []
    for i, (path, e) in enumerate(merged.items()):
        if not src.exists(path):
            notes.append(f"referenced media missing from export: {path}")
            continue
        records.append(SourceRecord(
            media_key=posixpath.splitext(posixpath.basename(path))[0],
            media_path=path,
            caption=e["caption"],
            published_at=to_utc(e["time"]),
            published_text=e["time"],
            record_index=i,
            carousel_index=e["carousel_index"],
            carousel_size=e["carousel_size"],
            media_kind=_media_kind(path),
            created_at=to_utc(e.get("created")),
            updated_at=to_utc(e.get("updated")),
            safe_metadata=e["props"],
        ))

    referenced = {r.media_path for r in records}
    unreferenced: dict[str, str] = {}
    other_html = [f for f in src.files() if f.startswith(act + "/") and f.endswith(".html")
                  and f not in posts_files]
    other_text = {f: src.read(f).decode("utf-8", "replace") for f in other_html}
    for m in media_files:
        if m in referenced:
            continue
        rel = posixpath.relpath(m, account_dir)
        where = [posixpath.splitext(posixpath.basename(f))[0] for f, t in other_text.items() if rel in t]
        unreferenced[m] = ",".join(where) or "unreferenced"

    account_match = re.match(r"instagram-(.+?)-\d{4}-\d{2}-\d{2}", posixpath.basename(account_dir))
    return ExportManifest(
        adapter=ADAPTER, adapter_version=ADAPTER_VERSION,
        account=account_match.group(1) if account_match else None,
        account_dir=account_dir,
        generated_at=header.get("generated_at"),
        coverage_from=header.get("coverage_from"),
        coverage_to=header.get("coverage_to"),
        display_utc_offset_minutes=offset, offset_evidence=evidence,
        records=records, media_files=media_files, unreferenced_media=unreferenced, notes=notes,
    )
