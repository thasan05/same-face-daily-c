import math
import os
import shutil

import cv2
import numpy as np
import pytest

from sfe.vision import composite as C
from sfe.vision import face as F
from sfe.vision import film as FILM


def test_model_checksum_and_detector_runs_on_blank_image():
    det = F.Detector()
    assert det.detect(np.full((600, 600, 3), 200, np.uint8)) == []
    a = F.analyse(det, np.full((600, 600, 3), 200, np.uint8))
    assert a.status == "no_face" and a.transform is None


def _landmarks_for(m_true: np.ndarray) -> np.ndarray:
    """Landmarks in an 'original' photo that a known similarity transform maps onto the template."""
    dst = F.TEMPLATE * F.ALIGNED_SIZE
    inv = cv2.invertAffineTransform(m_true)
    return (np.hstack([dst, np.ones((5, 1), np.float32)]) @ inv.T).astype(np.float32)


@pytest.mark.parametrize("angle, scale", [(0, 1.0), (7.5, 0.8), (-12, 1.3)])
def test_similarity_fit_recovers_rigid_transform(angle, scale):
    m_true = cv2.getRotationMatrix2D((512, 512), angle, scale).astype(np.float32)
    m_true[:, 2] += (30, -40)
    lm = _landmarks_for(m_true)
    m, residual = F.fit_similarity(lm)
    assert residual < 0.5
    np.testing.assert_allclose(m, m_true, atol=1e-2)


def test_fit_is_rigid_even_for_distorted_landmarks():
    lm = _landmarks_for(cv2.getRotationMatrix2D((512, 512), 0, 1).astype(np.float32))
    lm[3:] += (0, 120)  # mouth far too low: a rigid model cannot explain it
    m, residual = F.fit_similarity(lm)
    a, b = m[0, 0], m[1, 0]
    assert math.isclose(m[1, 1], a, abs_tol=1e-4) and math.isclose(m[0, 1], -b, abs_tol=1e-4)  # no shear
    io = (F.TEMPLATE[1, 0] - F.TEMPLATE[0, 0]) * F.ALIGNED_SIZE
    assert residual / io > F.MAX_RESIDUAL  # -> would be rejected, not forced


class _FakeDet:
    def __init__(self, faces):
        self.faces = faces

    def detect(self, img):
        return self.faces


def _face(m_true=None, score=0.95, bbox=(300, 300, 400, 400)):
    m_true = m_true if m_true is not None else cv2.getRotationMatrix2D((512, 512), 0, 1).astype(np.float32)
    return F.Face(bbox, _landmarks_for(m_true), score)


def test_analysis_statuses():
    img = np.zeros((1024, 1024, 3), np.uint8)
    assert F.analyse(_FakeDet([_face()]), img).status == "ok"
    assert F.analyse(_FakeDet([_face(score=0.5)]), img).status == "low_confidence"
    two = [_face(), _face(bbox=(0, 0, 380, 380))]
    assert F.analyse(_FakeDet(two), img).status == "multiple_faces"
    small_second = [_face(), _face(bbox=(0, 0, 60, 60))]
    a = F.analyse(_FakeDet(small_second), img)
    assert a.status == "ok" and "ignored" in a.reasons[0]
    tilted = cv2.getRotationMatrix2D((512, 512), 40, 1).astype(np.float32)
    assert F.analyse(_FakeDet([_face(tilted)]), img).status == "alignment_rejected"
    tiny = cv2.getRotationMatrix2D((512, 512), 0, 8).astype(np.float32)
    assert F.analyse(_FakeDet([_face(tiny)]), img).status == "alignment_rejected"


def test_warp_fills_outside_with_background_and_coverage_matches():
    img = np.full((400, 400, 3), 200, np.uint8)
    m = cv2.getRotationMatrix2D((200, 200), 0, 1).astype(np.float32)
    out = F.warp(img, m, size=600)
    assert tuple(int(v) for v in out[590, 590]) == F.BACKGROUND_BGR and tuple(out[100, 100]) == (200, 200, 200)
    cov = F.coverage(m, 400, 400, size=600)
    assert cov[100, 100] == 1 and cov[590, 590] == 0


def test_rolling_windows_include_all_photos_of_a_day():
    days = [1, 2, 2, 3, 10, 11]
    w = C.rolling_windows(days, 7)
    assert w[2] == [0, 1, 2] and w[3] == [0, 1, 2, 3]
    assert w[10] == [4]             # (3, 10] excludes day 3
    assert w[11] == [4, 5]


def test_weighted_mean_is_exact_and_respects_coverage():
    a = np.full((50, 50, 3), 100, np.uint8)
    b = np.full((50, 50, 3), 200, np.uint8)
    full = np.ones((50, 50), np.float32)
    half = full.copy()
    half[:, 25:] = 0
    out, counts = C.weighted_mean([(a, full), (b, half)])
    assert tuple(out[25, 5]) == (150, 150, 150)           # both photos
    assert counts[25, 40] == 1
    # area covered by only half the set fades towards the background, never to a smeared edge
    assert out[25, 45, 0] <= 100


def test_running_mean_add_remove():
    r = C.RunningMean((2, 2, 3))
    imgs = [np.full((2, 2, 3), v, np.uint8) for v in (10, 20, 30)]
    for i in imgs:
        r.add(i)
    r.remove(imgs[0])
    assert r.value()[0, 0, 0] == 25


def test_normalise_moves_luminance_towards_target():
    dark = np.full((F.ALIGNED_SIZE, F.ALIGNED_SIZE, 3), 60, np.uint8)
    before = C.luminance_stats(dark)[0]
    after = C.luminance_stats(C.normalise(dark, (150.0, 20.0)))[0]
    assert before < after < 150


def test_contact_sheet_layout():
    tiles = [(np.full((300, 200, 3), i * 20, np.uint8), f"DAY {i}") for i in range(10)]
    sheet = C.contact_sheet(tiles, columns=7, tile=100, gap=4, title="TEST")
    assert sheet.shape[1] == 7 * 100 + 8 * 4
    assert sheet.shape[0] > 2 * 100


@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg not installed")
def test_film_render(tmp_path):
    frames = [FILM.Frame(np.full((300, 300, 3), v, np.uint8), f"DAY {i}", "1 JANUARY 2026", 4)
              for i, v in enumerate((40, 120, 200))]
    frames.insert(0, FILM.Frame(FILM.title_card([("SAME.FACE.EVERYDAY", 30)], 320), hold=6))
    meta = FILM.render(frames, tmp_path / "f.mp4", size=320, crossfade=2)
    assert meta["frames"] == 6 + 3 * 4 + 3 * 2
    assert abs(FILM.probe_duration(tmp_path / "f.mp4") - meta["duration_seconds"]) < 0.2


@pytest.mark.skipif(not os.environ.get("SFE_REAL_EXPORT"), reason="SFE_REAL_EXPORT not set")
def test_real_photos_align(tmp_path):
    import datetime as dt
    from zoneinfo import ZoneInfo

    from sfe.importers import ExportSource, build_plan
    plan = build_plan(os.environ["SFE_REAL_EXPORT"], dt.date(2026, 1, 1), ZoneInfo("Asia/Dhaka"), read_images=False)
    det = F.Detector()
    statuses = []
    with ExportSource(os.environ["SFE_REAL_EXPORT"]) as src:
        for ph in plan.photos[::10]:
            statuses.append(F.analyse(det, F.decode(src.read(ph.record.media_path))).status)
    assert statuses.count("ok") == len(statuses)
