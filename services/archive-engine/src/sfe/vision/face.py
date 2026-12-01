"""Face detection (OpenCV YuNet) and conservative alignment.

Alignment is a *similarity* transform only — rotation, uniform scale, translation — fitted to
five landmarks (eyes, nose tip, mouth corners). Faces are never warped non-rigidly. When the
fit is poor, the face is too small, too rotated or ambiguous, the photo is flagged
`alignment_rejected` (with reasons) instead of being forced into the composites.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from importlib import resources
from pathlib import Path

import cv2
import numpy as np

DETECTOR = "opencv-yunet"
MODEL_FILE = "face_detection_yunet_2023mar.onnx"
MODEL_SHA256 = "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"
ALIGN_VERSION = 1
DETECTOR_VERSION = f"yunet-2023mar/align-v{ALIGN_VERSION}"

ALIGNED_SIZE = 1024
# Canonical 5-point template in a unit square (subject's right eye appears on image left).
TEMPLATE = np.array([
    [0.385, 0.415],  # right eye (image left)
    [0.615, 0.415],  # left eye (image right)
    [0.500, 0.540],  # nose tip
    [0.405, 0.650],  # right mouth corner
    [0.595, 0.650],  # left mouth corner
], dtype=np.float32)

MIN_SCORE = 0.80
MIN_INTEROCULAR_PX = 40
MAX_ROLL_DEG = 25.0
MAX_RESIDUAL = 0.12          # mean landmark error after fit, in inter-ocular units
AMBIGUOUS_SECOND_FACE = 0.60  # second face this large relative to the first = ambiguous


@dataclass
class Face:
    bbox: tuple[float, float, float, float]
    landmarks: np.ndarray  # (5, 2) in original pixels
    score: float

    @property
    def area(self) -> float:
        return self.bbox[2] * self.bbox[3]


@dataclass
class Analysis:
    status: str
    face_count: int
    face: Face | None = None
    transform: np.ndarray | None = None  # 2x3, original -> aligned
    roll_deg: float | None = None
    interocular_px: float | None = None
    residual: float | None = None
    reasons: list[str] = field(default_factory=list)


def model_path() -> Path:
    p = Path(str(resources.files("sfe") / "models" / MODEL_FILE))
    return p


def _iou(a, b) -> float:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    x1, y1, x2, y2 = max(ax, bx), max(ay, by), min(ax + aw, bx + bw), min(ay + ah, by + bh)
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    return inter / (aw * ah + bw * bh - inter + 1e-9)


class Detector:
    """YuNet is trained on small faces; self-portraits fill half the frame, so detection runs
    on a small copy first (480 px: confidence >= 0.93 on the real archive) and only falls back
    to larger sizes when nothing is found (e.g. a distant face)."""

    SIZES = (480, 800, 1280)

    def __init__(self, max_side: int | None = None):
        import hashlib
        path = model_path()
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        if digest != MODEL_SHA256:
            raise RuntimeError(f"face model checksum mismatch: {digest}")
        self.sizes = (max_side,) if max_side else self.SIZES
        self.net = cv2.FaceDetectorYN.create(str(path), "", (320, 320), 0.6, 0.3, 5000)

    def detect(self, bgr: np.ndarray) -> list[Face]:
        for side in self.sizes:
            faces = self._detect(bgr, side)
            if faces:
                return faces
        return []

    def _detect(self, bgr: np.ndarray, max_side: int) -> list[Face]:
        h, w = bgr.shape[:2]
        scale = min(1.0, max_side / max(h, w))
        small = cv2.resize(bgr, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA) \
            if scale < 1 else bgr
        self.net.setInputSize((small.shape[1], small.shape[0]))
        _, raw = self.net.detect(small)
        faces = []
        if raw is not None:
            for r in raw:
                bbox = tuple(float(v) / scale for v in r[:4])
                lm = (np.array(r[4:14], dtype=np.float32).reshape(5, 2)) / scale
                faces.append(Face(bbox, lm, float(r[14])))
        faces.sort(key=lambda f: f.area, reverse=True)
        kept: list[Face] = []
        for f in faces:  # suppress duplicate boxes of the same face
            if all(_iou(f.bbox, k.bbox) < 0.3 for k in kept):
                kept.append(f)
        return kept


def fit_similarity(landmarks: np.ndarray, size: int = ALIGNED_SIZE) -> tuple[np.ndarray, float]:
    """Least-squares similarity transform landmarks -> template. Returns (2x3 matrix, mean residual px)."""
    dst = TEMPLATE * size
    m, _ = cv2.estimateAffinePartial2D(landmarks.astype(np.float32), dst, method=cv2.LMEDS)
    if m is None:
        raise ValueError("could not fit transform")
    pts = np.hstack([landmarks, np.ones((5, 1), np.float32)]) @ m.T
    residual = float(np.mean(np.linalg.norm(pts - dst, axis=1)))
    return m.astype(np.float32), residual


def analyse(detector: Detector, bgr: np.ndarray) -> Analysis:
    faces = detector.detect(bgr)
    if not faces:
        return Analysis("no_face", 0, reasons=["no face detected"])
    face = faces[0]
    a = Analysis("ok", len(faces), face=face)
    if len(faces) > 1 and faces[1].area >= AMBIGUOUS_SECOND_FACE * face.area:
        a.status = "multiple_faces"
        a.reasons.append(f"{len(faces)} faces of similar size; cannot tell which is the subject")
        return a
    if len(faces) > 1:
        a.reasons.append(f"{len(faces) - 1} smaller face(s) ignored")
    if face.score < MIN_SCORE:
        a.status = "low_confidence"
        a.reasons.append(f"detector confidence {face.score:.2f} < {MIN_SCORE}")
        return a
    re, le = face.landmarks[0], face.landmarks[1]
    a.interocular_px = float(np.linalg.norm(le - re))
    a.roll_deg = math.degrees(math.atan2(float(le[1] - re[1]), float(le[0] - re[0])))
    if a.interocular_px < MIN_INTEROCULAR_PX:
        a.status = "alignment_rejected"
        a.reasons.append(f"face too small ({a.interocular_px:.0f}px between eyes)")
    if abs(a.roll_deg) > MAX_ROLL_DEG:
        a.status = "alignment_rejected"
        a.reasons.append(f"head rotated {a.roll_deg:.1f}°")
    m, residual = fit_similarity(face.landmarks)
    io_aligned = (TEMPLATE[1, 0] - TEMPLATE[0, 0]) * ALIGNED_SIZE
    a.residual = residual / io_aligned
    if a.residual > MAX_RESIDUAL:
        a.status = "alignment_rejected"
        a.reasons.append(f"landmarks do not fit a rigid face model (error {a.residual:.2f})")
    a.transform = m
    return a


BACKGROUND_BGR = (27, 24, 22)  # the website ground #16181b (BGR)


def warp(bgr: np.ndarray, m: np.ndarray, size: int = ALIGNED_SIZE) -> np.ndarray:
    """Rigid warp; areas outside the original photo are filled with the site background
    (replicating edge pixels produced visible streaks)."""
    return cv2.warpAffine(bgr, m, (size, size), flags=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_CONSTANT,
                          borderValue=BACKGROUND_BGR)


def coverage(m: np.ndarray, src_w: int, src_h: int, size: int = ALIGNED_SIZE) -> np.ndarray:
    """Float mask (0..1) of aligned pixels that come from the real photograph."""
    ones = np.ones((src_h, src_w), np.float32)
    mask = cv2.warpAffine(ones, m, (size, size), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT,
                          borderValue=0)
    return cv2.erode(mask, np.ones((3, 3), np.uint8))


def decode(data: bytes) -> np.ndarray:
    import io

    from PIL import Image, ImageOps
    with Image.open(io.BytesIO(data)) as im:
        rgb = np.asarray(ImageOps.exif_transpose(im).convert("RGB"))
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)


def encode_jpeg(bgr: np.ndarray, quality: int = 90) -> bytes:
    ok, buf = cv2.imencode(".jpg", bgr, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise RuntimeError("JPEG encode failed")
    return buf.tobytes()
