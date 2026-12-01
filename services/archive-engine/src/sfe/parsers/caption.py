"""Caption grammar for SAME.FACE.EVERYDAY.

The project's chronology lives only in the captions, in two observed shapes:

    Format A   "Day 326, November 22."        (day number first)
    Format B   "March 13, Day 72."            (date first)

Observed variations in the real export: abbreviated months (Jan, Feb, Jun), zero
padding (Day 01, October 02), optional trailing period, and free text after the
date ("Day 10, Jan 10, Today is my birthday 😂").

The parser never guesses. Anything outside the grammar is reported as ``partial``
or ``unrecognized`` and goes to the review queue. The caption text itself is never
modified; normalisation is applied only to a matching copy.

Bump PARSER_VERSION whenever a rule changes meaning, so stored parses can be
recomputed and compared.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

PARSER_VERSION = 1

_MONTHS: dict[str, int] = {}
for _i, _name in enumerate(
    ["january", "february", "march", "april", "may", "june", "july", "august",
     "september", "october", "november", "december"], start=1):
    _MONTHS[_name] = _i
    _MONTHS[_name[:3]] = _i
_MONTHS["sept"] = 9

_MON = r"(?P<mon>" + "|".join(sorted(_MONTHS, key=len, reverse=True)) + r")\.?"
_DAYNUM = r"day\s*(?:#|no\.?|number)?\s*(?P<n>\d{1,5})"
_MDAY = _MON + r"\s*(?P<d>\d{1,2})(?:st|nd|rd|th)?"
_SEP = r"\s*[,;:.\-–—|/]?\s*"
_END = r"\s*[.!]*\s*"

_RULES: tuple[tuple[str, re.Pattern[str], float], ...] = (
    ("A", re.compile(rf"^\s*{_DAYNUM}{_SEP}{_MDAY}{_END}$", re.I), 1.0),
    ("B", re.compile(rf"^\s*{_MDAY}{_SEP}{_DAYNUM}{_END}$", re.I), 1.0),
    ("A+text", re.compile(rf"^\s*{_DAYNUM}{_SEP}{_MDAY}(?![0-9])", re.I), 0.9),
    ("B+text", re.compile(rf"^\s*{_MDAY}{_SEP}{_DAYNUM}(?![0-9])", re.I), 0.9),
)
_ANY_DAYNUM = re.compile(r"\b" + _DAYNUM + r"\b", re.I)
_ANY_MDAY = re.compile(r"\b" + _MDAY + r"\b", re.I)


@dataclass(frozen=True, slots=True)
class CaptionParse:
    status: str  # parsed | partial | unrecognized | no_caption
    rule: str | None
    day_number: int | None
    month: int | None
    day: int | None
    trailing_text: str | None
    confidence: float
    parser_version: int = PARSER_VERSION

    @property
    def complete(self) -> bool:
        return self.status == "parsed" and None not in (self.day_number, self.month, self.day)


def _matching_copy(caption: str) -> str:
    text = unicodedata.normalize("NFKC", caption)
    # Some captions use non-breaking or zero-width spaces between tokens.
    text = re.sub(r"[​‌‍﻿]", "", text)
    return re.sub(r"\s+", " ", text).strip()


def parse_caption(caption: str | None) -> CaptionParse:
    """Parse a caption into project day number and calendar month/day (no year)."""
    if caption is None or not caption.strip():
        return CaptionParse("no_caption", None, None, None, None, None, 0.0)
    text = _matching_copy(caption)
    for rule, rx, confidence in _RULES:
        m = rx.match(text)
        if not m:
            continue
        n, month, day = int(m["n"]), _MONTHS[m["mon"].lower()], int(m["d"])
        trailing = text[m.end():].strip(" ,;:.-–—") or None
        if n < 1 or not 1 <= day <= 31:
            return CaptionParse("partial", rule, n if n >= 1 else None, month, None, trailing, 0.4)
        return CaptionParse("parsed", rule, n, month, day, trailing, confidence)
    dn, md = _ANY_DAYNUM.search(text), _ANY_MDAY.search(text)
    if dn or md:
        return CaptionParse(
            "partial", "anywhere",
            int(dn["n"]) if dn else None,
            _MONTHS[md["mon"].lower()] if md else None,
            int(md["d"]) if md else None,
            None, 0.5,
        )
    return CaptionParse("unrecognized", None, None, None, None, None, 0.0)
