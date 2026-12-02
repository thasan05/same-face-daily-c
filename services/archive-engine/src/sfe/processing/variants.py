"""Public display variants. Originals are never modified; variants are rebuilt from them.

Every variant is stripped of all metadata (EXIF, GPS, maker notes, XMP), converted to sRGB,
and stored under a content-hashed key so URLs can be cached forever.
"""
from __future__ import annotations

import base64
import hashlib
import io
from dataclasses import dataclass

from PIL import Image, ImageCms, ImageOps, features

PIPELINE_VERSION = 2
WIDTHS = (320, 640, 1080, 1600)  # 1600 px covers full-screen viewing; keeps storage small
JPEG_QUALITY = 84
AVIF_QUALITY = 58
_SRGB = ImageCms.createProfile("sRGB")


@dataclass(slots=True)
class Variant:
    variant: str
    width: int
    height: int
    format: str
    data: bytes

    @property
    def sha256(self) -> str:
        return hashlib.sha256(self.data).hexdigest()


def to_srgb(im: Image.Image) -> Image.Image:
    im = ImageOps.exif_transpose(im)
    icc = im.info.get("icc_profile")
    if icc:
        try:
            src = ImageCms.ImageCmsProfile(io.BytesIO(icc))
            im = ImageCms.profileToProfile(im, src, _SRGB, outputMode="RGB")
        except (ImageCms.PyCMSError, OSError):
            im = im.convert("RGB")
    return im.convert("RGB")


def _encode(im: Image.Image, fmt: str) -> bytes:
    buf = io.BytesIO()
    if fmt == "jpeg":
        im.save(buf, "JPEG", quality=JPEG_QUALITY, optimize=True, progressive=True, subsampling="4:2:0")
    elif fmt == "avif":
        im.save(buf, "AVIF", quality=AVIF_QUALITY, speed=8)
    elif fmt == "webp":
        im.save(buf, "WEBP", quality=80, method=5)
    else:
        raise ValueError(fmt)
    return buf.getvalue()


def modern_format() -> str:
    return "avif" if features.check("avif") else "webp"


def make_variants(original: bytes, widths: tuple[int, ...] = WIDTHS) -> tuple[list[Variant], str]:
    """Return display variants and a tiny base64 placeholder (LQIP)."""
    with Image.open(io.BytesIO(original)) as src:
        src.load()
        im = to_srgb(src)
    out: list[Variant] = []
    targets = sorted({w for w in widths if w < im.width} | {min(im.width, max(widths))})
    modern = modern_format()
    for w in targets:
        h = round(im.height * w / im.width)
        resized = im if w == im.width else im.resize((w, h), Image.Resampling.LANCZOS)
        for fmt in (modern, "jpeg"):
            ext = "jpg" if fmt == "jpeg" else fmt
            out.append(Variant(f"w{w}.{ext}", w, h, fmt, _encode(resized, fmt)))
    tiny = im.resize((16, max(1, round(16 * im.height / im.width))), Image.Resampling.BOX)
    buf = io.BytesIO()
    tiny.save(buf, "WEBP", quality=40)
    lqip = "data:image/webp;base64," + base64.b64encode(buf.getvalue()).decode()
    return out, lqip


def variant_key(photo_id: str, v: Variant) -> str:
    stem, ext = v.variant.rsplit(".", 1)
    return f"photos/{photo_id}/{stem}-{v.sha256[:10]}.{ext}"
