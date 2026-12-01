"""Facts about an original image file: hashes, dimensions and EXIF-derived capture data.

The perceptual hash is a 64-bit DCT hash (classic pHash). On this project almost every
photograph has the same framing, so similar-photo hints are only ever shown for review;
exact duplicates are decided by SHA-256 alone.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import io
from dataclasses import dataclass

import cv2
import numpy as np
from PIL import Image, ImageOps

EXIF_IFD = 0x8769
GPS_IFD = 0x8825
TAG_DATETIME_ORIGINAL = 0x9003
TAG_OFFSET_TIME_ORIGINAL = 0x9011
TAG_MAKE, TAG_MODEL = 0x010F, 0x0110

Image.MAX_IMAGE_PIXELS = 120_000_000  # guard against decompression bombs


@dataclass(slots=True)
class ImageFacts:
    sha256: str
    bytes: int
    width: int
    height: int
    format: str
    mode: str
    phash: str  # 16 hex chars
    has_exif: bool
    has_gps: bool
    camera_make: str | None
    camera_model: str | None
    capture_at: dt.datetime | None       # only when EXIF has DateTimeOriginal WITH an offset
    capture_local_naive: str | None      # DateTimeOriginal without offset, kept as text only


def phash_from_gray(gray: np.ndarray) -> str:
    small = cv2.resize(gray.astype(np.float32), (32, 32), interpolation=cv2.INTER_AREA)
    dct = cv2.dct(small)[:8, :8]
    med = np.median(dct.flatten()[1:])
    bits = (dct > med).flatten()
    value = 0
    for b in bits:
        value = (value << 1) | int(b)
    return f"{value:016x}"


def hamming(a: str, b: str) -> int:
    return (int(a, 16) ^ int(b, 16)).bit_count()


def _exif_capture(exif: Image.Exif) -> tuple[dt.datetime | None, str | None]:
    sub = exif.get_ifd(EXIF_IFD)
    raw = sub.get(TAG_DATETIME_ORIGINAL)
    if not raw:
        return None, None
    raw = str(raw).strip("\x00 ")
    off = sub.get(TAG_OFFSET_TIME_ORIGINAL)
    try:
        naive = dt.datetime.strptime(raw, "%Y:%m:%d %H:%M:%S")
    except ValueError:
        return None, raw
    if off:
        try:
            sign = 1 if str(off)[0] == "+" else -1
            hh, mm = str(off)[1:].split(":")
            tz = dt.timezone(sign * dt.timedelta(hours=int(hh), minutes=int(mm)))
            return naive.replace(tzinfo=tz).astimezone(dt.UTC), raw
        except (ValueError, IndexError):
            pass
    # No offset: the local time is real but its instant is unknown. Never invent a zone.
    return None, raw


def inspect_image(data: bytes) -> ImageFacts:
    sha = hashlib.sha256(data).hexdigest()
    with Image.open(io.BytesIO(data)) as im:
        im.load()
        fmt, mode = im.format or "unknown", im.mode
        exif = im.getexif()
        has_exif = len(exif) > 0
        has_gps = bool(exif.get_ifd(GPS_IFD)) if has_exif else False
        capture_at, capture_raw = _exif_capture(exif) if has_exif else (None, None)
        make = str(exif.get(TAG_MAKE)).strip("\x00 ") if exif.get(TAG_MAKE) else None
        model = str(exif.get(TAG_MODEL)).strip("\x00 ") if exif.get(TAG_MODEL) else None
        upright = ImageOps.exif_transpose(im)
        width, height = upright.size
        gray = np.asarray(upright.convert("L"))
    return ImageFacts(sha, len(data), width, height, fmt, mode, phash_from_gray(gray),
                      has_exif, has_gps, make, model, capture_at, capture_raw)
