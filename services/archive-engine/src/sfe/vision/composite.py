"""Computational composites built from aligned faces.

These are *averages of real photographs*, never generated imagery. Every output records which
photographs went into it (artifacts.input_photo_ids) and the site labels them as composites.

Exposure normalisation (optional, on by default) matches each aligned face's luminance mean
and contrast inside a central face ellipse to the set's median before averaging. It only
affects composites; originals and display variants are untouched.
"""
from __future__ import annotations

import cv2
import numpy as np

from .face import ALIGNED_SIZE

COMPOSITE_VERSION = 3
NORMALISE_STRENGTH = 0.7


def face_mask(size: int = ALIGNED_SIZE) -> np.ndarray:
    mask = np.zeros((size, size), np.uint8)
    cv2.ellipse(mask, (size // 2, int(size * 0.52)), (int(size * 0.19), int(size * 0.26)), 0, 0, 360, 255, -1)
    return mask > 0


_MASK_CACHE: dict[int, np.ndarray] = {}


def luminance_stats(bgr: np.ndarray) -> tuple[float, float]:
    size = bgr.shape[0]
    mask = _MASK_CACHE.setdefault(size, face_mask(size))
    lab_l = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)[..., 0].astype(np.float32)
    vals = lab_l[mask]
    return float(vals.mean()), float(vals.std() + 1e-3)


def normalise(bgr: np.ndarray, target: tuple[float, float], strength: float = NORMALISE_STRENGTH) -> np.ndarray:
    mean, std = luminance_stats(bgr)
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB).astype(np.float32)
    l_new = (lab[..., 0] - mean) * (target[1] / std) + target[0]
    lab[..., 0] = np.clip(lab[..., 0] * (1 - strength) + l_new * strength, 0, 255)
    return cv2.cvtColor(lab.astype(np.uint8), cv2.COLOR_LAB2BGR)


class RunningMean:
    """Exact sliding-window mean with float64 accumulation (add/remove)."""

    def __init__(self, shape):
        self.sum = np.zeros(shape, np.float64)
        self.n = 0

    def add(self, img: np.ndarray):
        self.sum += img
        self.n += 1

    def remove(self, img: np.ndarray):
        self.sum -= img
        self.n -= 1

    def value(self) -> np.ndarray:
        if self.n == 0:
            raise ValueError("empty window")
        return np.clip(np.rint(self.sum / self.n), 0, 255).astype(np.uint8)


def weighted_mean(pairs, background=(27, 24, 22)) -> tuple[np.ndarray, np.ndarray]:
    """Average of (image, coverage-mask) pairs; pixels no photograph covers get the background.
    Returns (image, count-map) where count-map is how many photos contributed per pixel."""
    acc = wsum = None
    for img, mask in pairs:
        if acc is None:
            acc = np.zeros(img.shape, np.float64)
            wsum = np.zeros(img.shape[:2], np.float64)
        acc += img.astype(np.float64) * mask[..., None]
        wsum += mask
    if acc is None or wsum is None:
        raise ValueError("no images")
    n = float(wsum.max())
    out = acc / np.maximum(wsum, 1e-6)[..., None]
    # Fade areas covered by only part of the set into the background (avoids stacked frame edges).
    frac = wsum / max(n, 1e-6)
    alpha = np.clip((frac - 0.55) / 0.35, 0, 1).astype(np.float32)
    k = max(3, (img.shape[0] // 40) | 1)
    alpha = cv2.GaussianBlur(alpha, (k, k), 0)[..., None]
    bg = np.array(background, np.float64)
    out = out * alpha + bg * (1 - alpha)
    return np.clip(np.rint(out), 0, 255).astype(np.uint8), wsum


def mean_of(images) -> np.ndarray:
    acc = None
    n = 0
    for img in images:
        acc = img.astype(np.float64) if acc is None else acc + img
        n += 1
    if acc is None:
        raise ValueError("no images")
    return np.clip(np.rint(acc / n), 0, 255).astype(np.uint8)


def rolling_windows(days: list[int], window: int) -> dict[int, list[int]]:
    """For each documented day d: indices of photos with day in (d - window, d]."""
    out: dict[int, list[int]] = {}
    lo = 0
    for hi, d in enumerate(days):
        while days[lo] <= d - window:
            lo += 1
        j = hi
        while j + 1 < len(days) and days[j + 1] == d:
            j += 1
        out[d] = list(range(lo, j + 1))
    return out


def contact_sheet(tiles: list[tuple[np.ndarray, str]], columns: int = 7, tile: int = 220, gap: int = 6,
                  title: str | None = None) -> np.ndarray:
    """Grid of square thumbnails with a small label under each (e.g. the day number)."""
    from PIL import Image, ImageDraw, ImageFont

    rows = max(1, -(-len(tiles) // columns))
    label_h = 26
    head = 70 if title else 0
    w = columns * tile + (columns + 1) * gap
    h = head + rows * (tile + label_h) + (rows + 1) * gap
    sheet = Image.new("RGB", (w, h), (12, 12, 11))
    draw = ImageDraw.Draw(sheet)
    try:
        font = ImageFont.load_default(size=16)
        big = ImageFont.load_default(size=30)
    except TypeError:  # very old Pillow
        font = big = ImageFont.load_default()
    if title:
        draw.text((gap * 2, 20), title, fill=(236, 232, 224), font=big)
    for i, (img, label) in enumerate(tiles):
        r, c = divmod(i, columns)
        x = gap + c * (tile + gap)
        y = head + gap + r * (tile + label_h + gap)
        rgb = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
        hh, ww = rgb.shape[:2]
        side = min(hh, ww)
        crop = rgb[(hh - side) // 2:(hh - side) // 2 + side, (ww - side) // 2:(ww - side) // 2 + side]
        sheet.paste(Image.fromarray(cv2.resize(crop, (tile, tile), interpolation=cv2.INTER_AREA)), (x, y))
        draw.text((x + 2, y + tile + 4), label, fill=(170, 165, 155), font=font)
    return cv2.cvtColor(np.asarray(sheet), cv2.COLOR_RGB2BGR)
