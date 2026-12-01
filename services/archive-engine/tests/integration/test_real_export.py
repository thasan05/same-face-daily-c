"""Regression test against the owner's real Instagram export.

The export is never committed. Point SFE_REAL_EXPORT at the ZIP or extracted folder:

    SFE_REAL_EXPORT=/path/to/meta-2026-Nov-22-...zip uv run pytest -m realzip

The expected values below were verified by hand against the November 22, 2026 export.
"""
import datetime as dt
import os
from zoneinfo import ZoneInfo

import pytest

from sfe.importers import build_plan, summarize

REAL = os.environ.get("SFE_REAL_EXPORT")
pytestmark = [pytest.mark.realzip,
              pytest.mark.skipif(not REAL, reason="SFE_REAL_EXPORT not set")]


@pytest.fixture(scope="module")
def plan():
    return build_plan(REAL, dt.date(2026, 1, 1), ZoneInfo("Asia/Dhaka"), similar_threshold=0)


def test_structure(plan):
    s = summarize(plan)
    assert s["account"] == "samefacedaily"
    assert s["integrity_problems"] == []
    assert s["display_utc_offset_minutes"] == -480
    assert s["full_history"] is True
    assert s["media_files"] == 329
    assert s["post_records"] == 326 and s["photos"] == 326
    assert sorted(v for v in s["unreferenced_media"].values()) == [
        "profile_photos,other_content", "recently_deleted_content", "stories"]


def test_caption_parsing(plan):
    s = summarize(plan)
    assert s["parse_status"] == {"parsed": 326}
    assert s["parse_rule"] == {"A": 318, "B": 7, "A+text": 1}
    birthday = next(p for p in plan.photos if p.parse.rule == "A+text")
    assert birthday.parse.day_number == 10 and birthday.parse.trailing_text.startswith("Today is my birthday")


def test_chronology(plan):
    s = summarize(plan)
    assert s["day_range"] == [1, 326]
    assert s["verification"] == {"verified": 324, "needs_review": 2}
    assert s["missing_days"] == [298]
    kinds = sorted((w["kind"], w["day"]) for w in s["warnings"])
    assert kinds == [("date_mismatch", 276), ("date_mismatch", 288), ("duplicate_date", None),
                     ("duplicate_day", 288), ("missing_day", 298)]
    sugg = {w["day"]: w["suggestion"] for w in s["warnings"] if w["kind"] == "date_mismatch"}
    assert sugg[288]["action"] == "set_day_number" and sugg[288]["value"] == 298
    assert sugg[276]["action"] == "set_capture_date" and sugg[276]["value"] == "2026-10-03"


def test_both_day_288_photos_are_preserved(plan):
    caps = sorted(p.record.caption for p in plan.photos if p.parse.day_number == 288)
    assert caps == ["Day 288, October 15.", "Day 288, October 25."]


def test_day_one_publication_is_new_year_in_dhaka_not_2025(plan):
    d1 = next(p for p in plan.photos if p.parse.day_number == 1)
    assert d1.record.published_text == "Dec 31, 2025 10:29 pm"
    assert d1.record.published_at.astimezone(ZoneInfo("Asia/Dhaka")).date() == dt.date(2026, 1, 1)


def test_no_exif_and_no_duplicates(plan):
    s = summarize(plan)
    assert s["exif"] == {"with_exif": 0, "with_gps": 0, "with_capture_time": 0}
    assert s["exact_duplicates"] == {}
