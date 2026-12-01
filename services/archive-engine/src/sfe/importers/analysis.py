"""Turn an export into an analysed, database-independent import plan.

This is what `sfe inspect` prints and what the database importer consumes.
"""
from __future__ import annotations

import datetime as dt
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from zoneinfo import ZoneInfo

from ..chronology import ChronoInput, ChronoResult, analyze, derive_year, expected_date
from ..parsers.caption import CaptionParse, parse_caption
from ..processing.imageinfo import ImageFacts, hamming, inspect_image
from . import instagram_html, instagram_json
from .model import ExportFormatError, ExportManifest, SourceRecord
from .source import ExportSource


@dataclass(slots=True)
class PlannedPhoto:
    record: SourceRecord
    parse: CaptionParse
    capture_date: dt.date | None
    caption_year: int | None
    expected_date: dt.date | None
    facts: ImageFacts | None
    invalid_date: bool = False


@dataclass(slots=True)
class ImportPlan:
    manifest: ExportManifest
    source_kind: str
    structure_fingerprint: str
    integrity_problems: list[str]
    photos: list[PlannedPhoto]
    skipped: list[tuple[str, str]]  # (media_path, reason)
    chronology: ChronoResult
    exact_duplicates: dict[str, list[str]]
    similar_pairs: list[tuple[str, str, int]] = field(default_factory=list)
    source_path: Path | None = None


def detect_adapter(src: ExportSource):
    files = src.files()
    if any(instagram_html.POSTS_RX.search(f) for f in files):
        return instagram_html
    if any(instagram_json.POSTS_RX.search(f) for f in files):
        return instagram_json
    raise ExportFormatError("no supported Instagram posts listing (HTML or JSON) was found in the export")


def resolve_capture_date(parse: CaptionParse, start: dt.date, tz: ZoneInfo,
                         published_at: dt.datetime | None) -> tuple[dt.date | None, bool]:
    if parse.month is None or parse.day is None:
        return None, False
    if parse.day_number is not None:
        anchor = expected_date(start, parse.day_number)
    elif published_at is not None:
        anchor = published_at.astimezone(tz).date()
    else:
        return None, False
    d = derive_year(parse.month, parse.day, anchor)
    return d, d is None


def build_plan(path, start: dt.date, tz: ZoneInfo, *, read_images: bool = True,
               similar_threshold: int = 2) -> ImportPlan:
    with ExportSource(path) as src:
        problems = src.verify()
        adapter = detect_adapter(src)
        manifest = adapter.read_export(src)
        photos: list[PlannedPhoto] = []
        skipped: list[tuple[str, str]] = []
        for rec in manifest.records:
            if rec.media_kind != "image":
                skipped.append((rec.media_path, f"{rec.media_kind} media is not a photograph"))
                continue
            facts = inspect_image(src.read(rec.media_path)) if read_images else None
            p = parse_caption(rec.caption)
            cdate, invalid = resolve_capture_date(p, start, tz, rec.published_at)
            photos.append(PlannedPhoto(
                rec, p, cdate, cdate.year if cdate else None,
                expected_date(start, p.day_number) if p.day_number else None, facts, invalid))
        fingerprint = src.fingerprint()
        kind = src.kind

    chrono = analyze(
        [ChronoInput(ph.record.media_key, ph.parse.day_number, ph.capture_date,
                     ph.record.published_at,
                     ph.parse.status if not ph.invalid_date else "invalid_date") for ph in photos],
        start, tz)

    dups: dict[str, list[str]] = {}
    similar: list[tuple[str, str, int]] = []
    if read_images:
        by_sha: dict[str, list[str]] = {}
        for ph in photos:
            assert ph.facts
            by_sha.setdefault(ph.facts.sha256, []).append(ph.record.media_key)
        dups = {k: v for k, v in by_sha.items() if len(v) > 1}
        for i, a in enumerate(photos):
            for b in photos[i + 1:]:
                d = hamming(a.facts.phash, b.facts.phash)  # type: ignore[union-attr]
                if d <= similar_threshold and a.facts.sha256 != b.facts.sha256:  # type: ignore[union-attr]
                    similar.append((a.record.media_key, b.record.media_key, d))
    return ImportPlan(manifest, kind, fingerprint, problems, photos, skipped, chrono, dups, similar, Path(path))


def summarize(plan: ImportPlan) -> dict:
    m = plan.manifest
    chrono = plan.chronology
    ver = Counter(chrono.verification.values())
    return {
        "adapter": f"{m.adapter} v{m.adapter_version}",
        "source": plan.source_kind,
        "account": m.account,
        "generated_at": m.generated_at.isoformat() if m.generated_at else None,
        "coverage": [m.coverage_from.isoformat() if m.coverage_from else None,
                     m.coverage_to.isoformat() if m.coverage_to else None],
        "full_history": m.is_full_history,
        "display_utc_offset_minutes": m.display_utc_offset_minutes,
        "integrity_problems": plan.integrity_problems,
        "media_files": len(m.media_files),
        "post_records": len(m.records),
        "photos": len(plan.photos),
        "skipped": plan.skipped,
        "unreferenced_media": m.unreferenced_media,
        "parse_status": dict(Counter(p.parse.status for p in plan.photos)),
        "parse_rule": dict(Counter(p.parse.rule for p in plan.photos)),
        "day_range": [min((p.parse.day_number for p in plan.photos if p.parse.day_number), default=None),
                      chrono.max_day],
        "verification": dict(ver),
        "missing_days": chrono.missing_days,
        "warnings": [
            {"kind": w.kind, "day": w.day_number, "photos": list(w.photo_ids), "message": w.message,
             "suggestion": w.suggestion}
            for w in chrono.warnings
        ],
        "exact_duplicates": plan.exact_duplicates,
        "similar_pairs": plan.similar_pairs,
        "exif": {
            "with_exif": sum(1 for p in plan.photos if p.facts and p.facts.has_exif),
            "with_gps": sum(1 for p in plan.photos if p.facts and p.facts.has_gps),
            "with_capture_time": sum(1 for p in plan.photos if p.facts and p.facts.capture_at),
        },
        "notes": m.notes,
    }
