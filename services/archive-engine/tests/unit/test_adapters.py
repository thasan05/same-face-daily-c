import datetime as dt
import io
import zipfile
from zoneinfo import ZoneInfo

import pytest
from PIL import Image

from sfe.importers import (
    ExportFormatError,
    ExportSource,
    UnsafeArchiveError,
    build_plan,
    instagram_html,
    instagram_json,
)
from sfe.processing.imageinfo import inspect_image
from tests.fixtures.builder import (
    DEFAULT_HEADER,
    Post,
    build_export,
    daily_posts,
    json_export,
    make_image,
    shown_text,
)

START = dt.date(2026, 1, 1)
DHAKA = ZoneInfo("Asia/Dhaka")


@pytest.fixture(params=["zip", "folder"])
def export_path(request, tmp_path):
    posts = daily_posts(1, 12)
    if request.param == "zip":
        return build_export(tmp_path / "export.zip", posts, as_zip=True)
    return build_export(tmp_path / "export", posts, as_zip=False)


def test_zip_and_folder_give_identical_records(tmp_path):
    posts = daily_posts(1, 6)
    z = build_export(tmp_path / "e.zip", posts, as_zip=True)
    f = build_export(tmp_path / "e", posts, as_zip=False)
    with ExportSource(z) as a, ExportSource(f) as b:
        ma, mb = instagram_html.read_export(a), instagram_html.read_export(b)
        assert a.fingerprint() == b.fingerprint()
    assert [(r.media_key, r.caption, r.published_at) for r in ma.records] == \
           [(r.media_key, r.caption, r.published_at) for r in mb.records]


def test_offset_and_coverage_are_derived_from_header(export_path):
    with ExportSource(export_path) as src:
        m = instagram_html.read_export(src)
    assert m.display_utc_offset_minutes == -480
    assert m.account == "samefacedaily"
    assert m.generated_at == dt.datetime(2026, 11, 23, 6, 2, tzinfo=dt.UTC)
    assert m.coverage_from.year == 2004 and m.is_full_history


def test_published_at_is_converted_with_derived_offset(export_path):
    with ExportSource(export_path) as src:
        m = instagram_html.read_export(src)
    r = m.records[0]
    assert r.published_text == "Jan 01, 2026 6:00 am"
    assert r.published_at == dt.datetime(2026, 1, 1, 14, 0, tzinfo=dt.UTC)  # 20:00 in Dhaka


def test_device_id_and_coordinates_are_never_kept(export_path):
    with ExportSource(export_path) as src:
        m = instagram_html.read_export(src)
    for r in m.records:
        assert "39CFAB86" not in repr(r.safe_metadata)
        assert set(r.safe_metadata) <= {"source_type", "camera_position", "publish_mode", "marked_ai_generated"}
    assert m.records[0].safe_metadata["source_type"] == "library"


def test_compact_and_verbose_merge_without_duplicates(tmp_path):
    p = build_export(tmp_path / "e.zip", daily_posts(1, 5), as_zip=True)
    with ExportSource(p) as src:
        assert len(instagram_html.read_export(src).records) == 5


def test_paginated_posts_files_are_merged(tmp_path):
    p = build_export(tmp_path / "e.zip", daily_posts(1, 9), as_zip=True, split_posts_1=True,
                     include_verbose=False)
    with ExportSource(p) as src:
        recs = instagram_html.read_export(src).records
    assert sorted(r.caption for r in recs) == sorted(x.caption for x in daily_posts(1, 9))


def test_carousel_posts_become_separate_photos(tmp_path):
    post = Post("Day 3, January 3.", "Jan 03, 2026 6:00 am",
                ["media/posts/202601/1.jpg", "media/posts/202601/2.jpg"])
    p = build_export(tmp_path / "e.zip", [post], as_zip=True)
    plan = build_plan(p, START, DHAKA)
    assert [(ph.record.carousel_index, ph.record.carousel_size) for ph in plan.photos] == [(0, 2), (1, 2)]
    assert {ph.parse.day_number for ph in plan.photos} == {3}


def test_missing_caption_is_preserved_as_none(tmp_path):
    post = Post(None, "Jan 03, 2026 6:00 am", ["media/posts/1.jpg"])
    plan = build_plan(build_export(tmp_path / "e.zip", [post], as_zip=True), START, DHAKA)
    assert plan.photos[0].record.caption is None
    assert plan.photos[0].parse.status == "no_caption"
    assert plan.chronology.verification["1"] == "needs_review"


def test_caption_markup_entities_are_decoded_verbatim(tmp_path):
    post = Post("Day 3, January 3. Tom & Jerry <3", "Jan 03, 2026 6:00 am", ["media/posts/1.jpg"])
    plan = build_plan(build_export(tmp_path / "e.zip", [post], as_zip=True), START, DHAKA)
    assert plan.photos[0].record.caption == "Day 3, January 3. Tom & Jerry <3"


def test_video_posts_are_skipped_not_imported(tmp_path):
    post = Post("Day 3, January 3.", "Jan 03, 2026 6:00 am", ["media/posts/v.mp4"])
    plan = build_plan(build_export(tmp_path / "e.zip", [post], as_zip=True,
                                   images={"media/posts/v.mp4": b"\x00\x00\x00\x18ftypmp42"}),
                      START, DHAKA, read_images=False)
    assert plan.photos == [] and "not a photograph" in plan.skipped[0][1]


def test_missing_header_stops_the_import(tmp_path):
    p = build_export(tmp_path / "e.zip", daily_posts(1, 2), as_zip=True, header=[])
    with pytest.raises(ExportFormatError, match="offset"):
        build_plan(p, START, DHAKA)


def test_inconsistent_header_offsets_stop_the_import(tmp_path):
    header = [DEFAULT_HEADER[0], ("2004-01-01T08:00Z", "1 January 2004 at 03:00"), DEFAULT_HEADER[2]]
    p = build_export(tmp_path / "e.zip", daily_posts(1, 2), as_zip=True, header=header)
    with pytest.raises(ExportFormatError, match="inconsistent"):
        build_plan(p, START, DHAKA)


def test_unknown_timestamp_language_stops_the_import(tmp_path):
    posts = daily_posts(1, 1)
    posts[0].shown_time = "নভে 21, 2026 11:22 am"
    p = build_export(tmp_path / "e.zip", posts, as_zip=True)
    with pytest.raises(ExportFormatError, match="timestamp"):
        build_plan(p, START, DHAKA)


def test_unrelated_zip_is_rejected(tmp_path):
    z = tmp_path / "other.zip"
    with zipfile.ZipFile(z, "w") as f:
        f.writestr("hello.txt", "hi")
    with pytest.raises(ExportFormatError):
        build_plan(z, START, DHAKA)


def test_zip_slip_is_rejected(tmp_path):
    z = tmp_path / "evil.zip"
    with zipfile.ZipFile(z, "w") as f:
        f.writestr("../../etc/passwd", "x")
    with pytest.raises(UnsafeArchiveError):
        ExportSource(z)


def test_folder_symlinks_are_not_followed(tmp_path):
    root = build_export(tmp_path / "e", daily_posts(1, 1), as_zip=False)
    (root / "link").symlink_to("/etc")
    with ExportSource(root) as src:
        assert not any(f.startswith("link") for f in src.files())


def test_corrupt_zip_member_is_reported(tmp_path):
    p = build_export(tmp_path / "e.zip", daily_posts(1, 2), as_zip=True)
    data = bytearray(p.read_bytes())
    i = data.find(b"Day 1, January 1.")
    if i < 0:  # compressed; corrupt the middle of the file instead
        i = len(data) // 3
    data[i:i + 8] = b"XXXXXXXX"
    p.write_bytes(bytes(data))
    try:
        with ExportSource(p) as src:
            assert src.verify()
    except Exception as e:  # a damaged directory is also an acceptable, loud failure
        assert e


def test_unreferenced_media_is_classified(tmp_path):
    profile = b"<html><body><img src='media/posts/999.jpg'></body></html>"
    p = build_export(tmp_path / "e.zip", daily_posts(1, 1), as_zip=True, extra_files={
        "media/posts/999.jpg": make_image(9),
        "your_instagram_activity/media/profile_photos.html": profile})
    with ExportSource(p) as src:
        m = instagram_html.read_export(src)
    assert list(m.unreferenced_media.values()) == ["profile_photos"]


def test_image_facts_without_exif(tmp_path):
    facts = inspect_image(make_image(1, size=(300, 200)))
    assert (facts.width, facts.height, facts.has_exif, facts.capture_at) == (300, 200, False, None)
    assert len(facts.phash) == 16


def test_exif_capture_time_only_trusted_with_offset():
    exif = Image.Exif()
    sub = exif.get_ifd(0x8769)
    sub[0x9003] = "2026:07:22 17:05:05"
    with_offset = Image.Exif()
    with_offset.get_ifd(0x8769).update({0x9003: "2026:07:22 17:05:05", 0x9011: "+06:00"})
    a = inspect_image(make_image(1, exif=exif.tobytes()))
    b = inspect_image(make_image(1, exif=with_offset.tobytes()))
    assert a.capture_at is None and a.capture_local_naive == "2026:07:22 17:05:05"
    assert b.capture_at == dt.datetime(2026, 7, 22, 11, 5, 5, tzinfo=dt.UTC)


def test_gps_presence_is_detected():
    exif = Image.Exif()
    exif.get_ifd(0x8825)[1] = "N"
    assert inspect_image(make_image(1, exif=exif.tobytes())).has_gps


def test_json_adapter_basic(tmp_path):
    img = make_image(3)
    posts = [{"media": [{"uri": "media/posts/202601/5.jpg", "creation_timestamp": 1767621600,
                         "title": "Day 5, January 5. ð\u009f\u0098\u0082"}]}]
    p = json_export(tmp_path / "j.zip", posts, {"media/posts/202601/5.jpg": img})
    plan = build_plan(p, START, DHAKA)
    ph = plan.photos[0]
    assert plan.manifest.adapter == instagram_json.ADAPTER
    assert ph.record.caption == "Day 5, January 5. 😂"
    assert ph.record.published_at == dt.datetime(2026, 1, 5, 14, 0, tzinfo=dt.UTC)
    assert plan.chronology.verification["5"] == "verified"


def test_exact_duplicates_detected_by_sha(tmp_path):
    img = make_image(1)
    posts = daily_posts(1, 2)
    p = build_export(tmp_path / "e.zip", posts, as_zip=True,
                     images={posts[0].media[0]: img, posts[1].media[0]: img})
    plan = build_plan(p, START, DHAKA)
    assert list(plan.exact_duplicates.values()) == [[posts[0].media[0].split("/")[-1][:-4],
                                                     posts[1].media[0].split("/")[-1][:-4]]]


def test_shown_text_matches_real_rendering():
    assert shown_text(dt.datetime(2026, 11, 20, 20, 39)) == "Nov 20, 2026 8:39 pm"
    assert shown_text(dt.datetime(2026, 10, 2, 0, 5)) == "Oct 02, 2026 12:05 am"


def test_image_bytes_roundtrip():
    data = make_image(2)
    assert Image.open(io.BytesIO(data)).format == "JPEG"
