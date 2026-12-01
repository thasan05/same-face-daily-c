"""Chronology engine: pure functions, no database, no I/O.

Concepts kept strictly apart:
    day_number        project sequence number, from the caption
    capture_date      calendar date stated by the caption (year derived, see derive_year)
    published_at      Instagram publication instant (UTC), from the export
    actual_capture_at real capture time, only when reliably known (EXIF); never invented

Rules:
    expected_date(N) = start_date + (N - 1) days       (numbering never restarts in January)
    verified        <=> complete caption parse
                        and capture_date == expected_date(day_number)
                        and publication date (project timezone) within [capture_date-1, capture_date+2]
Anything else is "needs_review". Nothing is ever corrected automatically: the engine
emits warnings and, where the evidence is strong, *suggestions* for the owner.
"""
from __future__ import annotations

import datetime as dt
from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass, field
from zoneinfo import ZoneInfo

PUBLICATION_WINDOW = (-1, 2)  # days relative to capture_date


def expected_date(start: dt.date, day_number: int) -> dt.date:
    return start + dt.timedelta(days=day_number - 1)


def expected_day_number(start: dt.date, date: dt.date) -> int:
    return (date - start).days + 1


def derive_year(month: int, day: int, anchor: dt.date) -> dt.date | None:
    """Pick the year that puts (month, day) closest to ``anchor``.

    Captions carry no year. The anchor is the expected date for the caption's day
    number (or the publication date when there is no day number). Returns None for
    impossible dates such as February 30.
    """
    candidates = []
    for year in (anchor.year - 1, anchor.year, anchor.year + 1):
        try:
            candidates.append(dt.date(year, month, day))
        except ValueError:
            continue
    if not candidates:
        return None
    return min(candidates, key=lambda d: (abs((d - anchor).days), d))


@dataclass(slots=True)
class ChronoInput:
    photo_id: str
    day_number: int | None
    capture_date: dt.date | None
    published_at: dt.datetime | None  # aware UTC
    parse_status: str
    owner_verified: bool = False  # a manual correction/approval exists for this photo
    hidden: bool = False


@dataclass(slots=True)
class Warning:
    kind: str
    photo_ids: tuple[str, ...]
    day_number: int | None
    message: str
    details: dict = field(default_factory=dict)
    suggestion: dict | None = None

    @property
    def key(self) -> str:
        """Stable identity used to avoid re-opening the same warning on every import."""
        ids = ",".join(sorted(self.photo_ids))
        return f"{self.kind}:{self.day_number}:{ids}"


@dataclass(slots=True)
class ChronoResult:
    verification: dict[str, str]  # photo_id -> verified | owner_verified | needs_review
    reasons: dict[str, list[str]]
    warnings: list[Warning]
    max_day: int | None
    missing_days: list[int]


def _pub_local_date(published_at: dt.datetime | None, tz: ZoneInfo) -> dt.date | None:
    return published_at.astimezone(tz).date() if published_at else None


def _md(d: dt.date) -> str:
    return f"{d:%B} {d.day}"


def analyze(items: Iterable[ChronoInput], start: dt.date, tz: ZoneInfo) -> ChronoResult:
    items = [i for i in items if not i.hidden]
    verification: dict[str, str] = {}
    reasons: dict[str, list[str]] = defaultdict(list)
    warnings: list[Warning] = []

    for it in items:
        r = reasons[it.photo_id]
        if it.parse_status != "parsed" or it.day_number is None or it.capture_date is None:
            r.append(f"caption {it.parse_status}")
            if not it.owner_verified:
                warnings.append(Warning(
                    "unparsed_caption", (it.photo_id,), it.day_number,
                    "Caption could not be fully parsed into a day number and date.",
                    {"parse_status": it.parse_status}))
        else:
            exp = expected_date(start, it.day_number)
            if it.capture_date != exp:
                r.append(f"caption date {it.capture_date} != expected {exp}")
            pub = _pub_local_date(it.published_at, tz)
            if pub is not None:
                delta = (pub - it.capture_date).days
                if not PUBLICATION_WINDOW[0] <= delta <= PUBLICATION_WINDOW[1]:
                    r.append(f"published {delta:+d} days from caption date")
        if it.owner_verified:
            verification[it.photo_id] = "owner_verified"
        else:
            verification[it.photo_id] = "needs_review" if r else "verified"

    # --- duplicate day numbers -------------------------------------------------
    by_day: dict[int, list[ChronoInput]] = defaultdict(list)
    for it in items:
        if it.day_number is not None:
            by_day[it.day_number].append(it)
    for n, group in sorted(by_day.items()):
        if len(group) > 1 and not all(g.owner_verified for g in group):
            warnings.append(Warning(
                "duplicate_day", tuple(g.photo_id for g in group), n,
                f"{len(group)} photographs are labelled Day {n}.",
                {"captions_dates": [str(g.capture_date) for g in group]}))

    # --- duplicate calendar dates ---------------------------------------------
    by_date: dict[dt.date, list[ChronoInput]] = defaultdict(list)
    for it in items:
        if it.capture_date is not None:
            by_date[it.capture_date].append(it)
    for d, group in sorted(by_date.items()):
        days = {g.day_number for g in group}
        if len(group) > 1 and len(days) > 1 and not all(g.owner_verified for g in group):
            warnings.append(Warning(
                "duplicate_date", tuple(g.photo_id for g in group), None,
                f"{len(group)} photographs with different day numbers state the date {d}.",
                {"date": d.isoformat(), "day_numbers": sorted(x for x in days if x is not None)}))

    # --- missing day numbers ------------------------------------------------------
    numbered = sorted(by_day)
    max_day = numbered[-1] if numbered else None
    missing = [n for n in range(1, (max_day or 0) + 1) if n not in by_day]
    for n in missing:
        warnings.append(Warning(
            "missing_day", (), n, f"No photograph is labelled Day {n}.",
            {"expected_date": expected_date(start, n).isoformat()}))

    # --- per-photo date mismatch with suggestions -------------------------------
    missing_set = set(missing)
    for it in items:
        if it.owner_verified or it.day_number is None or it.capture_date is None:
            continue
        exp = expected_date(start, it.day_number)
        if it.capture_date == exp:
            continue
        pub = _pub_local_date(it.published_at, tz)
        suggestion = _suggest(start, it, exp, pub, missing_set, by_day)
        warnings.append(Warning(
            "date_mismatch", (it.photo_id,), it.day_number,
            f"Day {it.day_number} should be {_md(exp)}, {exp.year} but the caption says {_md(it.capture_date)}.",
            {"expected_date": exp.isoformat(), "caption_date": it.capture_date.isoformat(),
             "published_local_date": pub.isoformat() if pub else None,
             "offset_days": (it.capture_date - exp).days},
            suggestion))

    return ChronoResult(verification, dict(reasons), warnings, max_day, missing)


def _suggest(start: dt.date, it: ChronoInput, exp: dt.date, pub: dt.date | None,
             missing: set[int], by_day: dict[int, list[ChronoInput]]) -> dict | None:
    """Evidence-based suggestion. Never applied automatically."""
    assert it.capture_date is not None and it.day_number is not None
    caption_day = expected_day_number(start, it.capture_date)
    pub_near_caption = pub is not None and PUBLICATION_WINDOW[0] <= (pub - it.capture_date).days <= 2
    pub_near_expected = pub is not None and PUBLICATION_WINDOW[0] <= (pub - exp).days <= 2

    # Case 1: the date is right, the day number is a typo that collides with another photo,
    # and the date's own day number is missing. (Observed: "Day 288, October 25." = Day 298.)
    if caption_day in missing and len(by_day.get(it.day_number, [])) > 1 and pub_near_caption:
        return {
            "action": "set_day_number", "value": caption_day,
            "reason": (f"Day {caption_day} is missing, the caption date {_md(it.capture_date)} is "
                       f"exactly Day {caption_day}, Day {it.day_number} is already used, and the "
                       "publication date agrees with the caption date."),
        }
    # Case 2: the day number is right and the date is a typo (Observed: "Day 276, September 03.").
    if pub_near_expected and not pub_near_caption:
        return {
            "action": "set_capture_date", "value": exp.isoformat(),
            "reason": (f"Day {it.day_number} is {_md(exp)}, and it was published on "
                       f"{_md(pub)}; the caption date {_md(it.capture_date)} looks like a typo."),
        }
    return None
