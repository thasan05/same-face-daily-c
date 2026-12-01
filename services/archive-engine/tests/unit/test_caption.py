import pytest

from sfe.parsers.caption import PARSER_VERSION, parse_caption


@pytest.mark.parametrize(
    "caption, rule, n, month, day",
    [
        # Every shape observed in the real November 2026 export
        ("Day 326, November 22.", "A", 326, 11, 22),
        ("Day 14, Jan 14", "A", 14, 1, 14),
        ("Day 40, Feb 9.", "A", 40, 2, 9),
        ("Day 160, Jun 09.", "A", 160, 6, 9),
        ("Day 200, July 19", "A", 200, 7, 19),
        ("Day 01, Jan 01.", "A", 1, 1, 1),
        ("Day 275, October 02.", "A", 275, 10, 2),
        ("March 13, Day 72.", "B", 72, 3, 13),
        ("Jan 12, Day 12", "B", 12, 1, 12),
        ("Jan 02, Day 02.", "B", 2, 1, 2),
        ("Feb 26, Day 57.", "B", 57, 2, 26),
        # Plausible future variations
        ("day 366 , january 1", "A", 366, 1, 1),
        ("DAY 400 — Feb 4!", "A", 400, 2, 4),
        ("Day #12: Jan 12", "A", 12, 1, 12),
        ("Day 12 - Jan. 12th", "A", 12, 1, 12),
        ("Sept 3, Day 246.", "B", 246, 9, 3),
        ("Day 326, November 22.", "A", 326, 11, 22),
        ("  Day 5,January 5  ", "A", 5, 1, 5),
    ],
)
def test_parses_known_formats(caption, rule, n, month, day):
    p = parse_caption(caption)
    assert p.status == "parsed"
    assert (p.rule, p.day_number, p.month, p.day) == (rule, n, month, day)
    assert p.confidence == 1.0
    assert p.parser_version == PARSER_VERSION


def test_trailing_text_is_kept_and_lowers_confidence():
    p = parse_caption("Day 10, Jan 10, Today is my birthday 😂")
    assert (p.status, p.rule, p.day_number, p.month, p.day) == ("parsed", "A+text", 10, 1, 10)
    assert p.trailing_text == "Today is my birthday 😂"
    assert p.confidence == 0.9


def test_date_first_with_text():
    p = parse_caption("March 1, Day 60. First day of spring term")
    assert (p.rule, p.day_number, p.month, p.day) == ("B+text", 60, 3, 1)


@pytest.mark.parametrize("caption", [None, "", "   "])
def test_no_caption(caption):
    assert parse_caption(caption).status == "no_caption"


def test_only_day_number_is_partial_not_guessed():
    p = parse_caption("Day 300 🔥")
    assert p.status == "partial"
    assert p.day_number == 300 and p.month is None
    assert not p.complete


def test_only_date_is_partial():
    p = parse_caption("Happy new year! January 1")
    assert p.status == "partial" and p.day_number is None and (p.month, p.day) == (1, 1)


def test_unrelated_text_is_unrecognized():
    p = parse_caption("So that you can text me 🤷‍♂️")
    assert p.status == "unrecognized" and p.confidence == 0


def test_impossible_day_of_month_is_partial():
    assert parse_caption("Day 10, Jan 45").status == "partial"


def test_day_zero_is_not_accepted():
    assert parse_caption("Day 0, Jan 1").status == "partial"


def test_number_does_not_bleed_into_date():
    # "Jan 123" must not be read as Jan 12
    assert parse_caption("Day 5, Jan 123").status != "parsed"


def test_parse_does_not_modify_caption():
    original = "Day 10, Jan 10, Today is my birthday 😂"
    parse_caption(original)
    assert original == "Day 10, Jan 10, Today is my birthday 😂"
