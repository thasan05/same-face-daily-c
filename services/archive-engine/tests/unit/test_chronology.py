import datetime as dt
from zoneinfo import ZoneInfo

from sfe.chronology import ChronoInput, analyze, derive_year, expected_date, expected_day_number

START = dt.date(2026, 1, 1)
DHAKA = ZoneInfo("Asia/Dhaka")


def evening(d: dt.date) -> dt.datetime:
    return dt.datetime(d.year, d.month, d.day, 20, 0, tzinfo=DHAKA).astimezone(dt.UTC)


def item(pid, n, d, pub=None, status="parsed", **kw):
    return ChronoInput(pid, n, d, pub if pub is not None else (evening(d) if d else None), status, **kw)


def test_expected_dates_continue_across_years():
    assert expected_date(START, 1) == dt.date(2026, 1, 1)
    assert expected_date(START, 365) == dt.date(2026, 12, 31)
    assert expected_date(START, 366) == dt.date(2027, 1, 1)
    assert expected_date(START, 731) == dt.date(2028, 1, 1)
    assert expected_date(START, 790) == dt.date(2028, 2, 29)  # leap year
    assert expected_day_number(START, dt.date(2027, 1, 1)) == 366


def test_derive_year_uses_expected_date_anchor():
    assert derive_year(1, 1, expected_date(START, 366)) == dt.date(2027, 1, 1)
    assert derive_year(12, 31, expected_date(START, 366)) == dt.date(2026, 12, 31)
    assert derive_year(2, 29, dt.date(2028, 2, 28)) == dt.date(2028, 2, 29)
    assert derive_year(2, 30, dt.date(2026, 2, 28)) is None


def test_clean_sequence_is_fully_verified():
    items = [item(str(n), n, expected_date(START, n)) for n in range(1, 40)]
    r = analyze(items, START, DHAKA)
    assert set(r.verification.values()) == {"verified"}
    assert r.warnings == [] and r.missing_days == []


def test_real_world_day_288_and_298_case():
    """Reproduces the November export: two Day 288s, Day 298 missing."""
    items = [item(str(n), n, expected_date(START, n)) for n in range(280, 300) if n != 298]
    items.append(item("typo", 288, dt.date(2026, 10, 25)))
    r = analyze(items, START, DHAKA)
    assert r.verification["288"] == "verified"
    assert r.verification["typo"] == "needs_review"
    kinds = {(w.kind, w.day_number) for w in r.warnings}
    assert ("duplicate_day", 288) in kinds and ("missing_day", 298) in kinds
    mismatch = next(w for w in r.warnings if w.kind == "date_mismatch")
    assert mismatch.suggestion == {**mismatch.suggestion, "action": "set_day_number", "value": 298}


def test_real_world_month_typo_case():
    """'Day 276, September 03.' published on October 3."""
    items = [item(str(n), n, expected_date(START, n)) for n in range(240, 280) if n != 276]
    items.append(item("typo", 276, dt.date(2026, 9, 3), pub=evening(dt.date(2026, 10, 3))))
    r = analyze(items, START, DHAKA)
    assert r.verification["typo"] == "needs_review"
    w = next(w for w in r.warnings if w.kind == "date_mismatch")
    assert w.suggestion["action"] == "set_capture_date" and w.suggestion["value"] == "2026-10-03"
    assert any(w.kind == "duplicate_date" for w in r.warnings)  # collides with Day 246


def test_late_posting_within_window_is_verified():
    d = expected_date(START, 50)
    after_midnight = dt.datetime(d.year, d.month, d.day + 1, 0, 30, tzinfo=DHAKA).astimezone(dt.UTC)
    r = analyze([item("x", 50, d, pub=after_midnight)], START, DHAKA)
    assert r.verification["x"] == "verified"


def test_publication_far_from_caption_needs_review_without_suggestion():
    d = expected_date(START, 50)
    r = analyze([item("x", 50, d, pub=evening(d + dt.timedelta(days=9)))], START, DHAKA)
    assert r.verification["x"] == "needs_review"
    assert "published +9 days" in r.reasons["x"][0]


def test_multiple_photos_same_day_with_same_number_and_date_are_kept():
    d = expected_date(START, 10)
    r = analyze([item("a", 10, d), item("b", 10, d)], START, DHAKA)
    assert r.verification == {"a": "verified", "b": "verified"}
    # still reported (never deleted); days 1-9 are legitimately missing in this tiny archive
    assert [w.kind for w in r.warnings if w.kind != "missing_day"] == ["duplicate_day"]


def test_unparsed_caption_warning():
    r = analyze([ChronoInput("u", None, None, None, "unrecognized")], START, DHAKA)
    assert r.verification["u"] == "needs_review"
    assert r.warnings[0].kind == "unparsed_caption"


def test_owner_verified_silences_warnings_but_is_reported_as_such():
    r = analyze([item("a", 10, dt.date(2026, 3, 3), owner_verified=True)], START, DHAKA)
    assert r.verification["a"] == "owner_verified"
    assert not [w for w in r.warnings if w.kind == "date_mismatch"]


def test_hidden_photos_are_ignored():
    d = expected_date(START, 1)
    r = analyze([item("a", 1, d), item("h", 1, d, hidden=True)], START, DHAKA)
    assert r.warnings == []


def test_warning_keys_are_stable():
    items = [item("a", 1, expected_date(START, 1)), item("b", 1, expected_date(START, 1))]
    k1 = [w.key for w in analyze(items, START, DHAKA).warnings]
    k2 = [w.key for w in analyze(list(reversed(items)), START, DHAKA).warnings]
    assert k1 == k2
