"""Timelapses and annual documentary films with FFmpeg.

Frames are rendered by Python (aligned faces + typographic overlays drawn with Pillow, so no
font configuration is needed for FFmpeg) and encoded to H.264/yuv420p MP4 for universal playback.
Encoding uses -preset veryfast; quality is held by CRF.
"""
from __future__ import annotations

import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

FILM_VERSION = 1
FPS = 24


def ffmpeg_bin() -> str:
    path = shutil.which("ffmpeg")
    if not path:
        raise RuntimeError("FFmpeg is not installed")
    return path


@dataclass
class Frame:
    image: np.ndarray        # BGR
    caption: str | None = None
    subcaption: str | None = None
    hold: int = 3            # frames


def _font(size: int):
    from PIL import ImageFont
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def overlay(img: np.ndarray, caption: str | None, sub: str | None, out_size: int) -> np.ndarray:
    from PIL import Image, ImageDraw
    frame = cv2.resize(img, (out_size, out_size), interpolation=cv2.INTER_AREA)
    if not caption and not sub:
        return frame
    pil = Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
    d = ImageDraw.Draw(pil, "RGBA")
    d.rectangle([0, out_size - 96, out_size, out_size], fill=(10, 10, 9, 150))
    if caption:
        d.text((40, out_size - 86), caption, fill=(240, 236, 228, 255), font=_font(40))
    if sub:
        d.text((40, out_size - 38), sub, fill=(190, 184, 172, 255), font=_font(22))
    return cv2.cvtColor(np.asarray(pil), cv2.COLOR_RGB2BGR)


def title_card(lines: list[tuple[str, int]], size: int, bg=(11, 11, 10)) -> np.ndarray:
    from PIL import Image, ImageDraw
    pil = Image.new("RGB", (size, size), bg[::-1])
    d = ImageDraw.Draw(pil)
    total = sum(s + 18 for _, s in lines)
    y = (size - total) // 2
    for text, s in lines:
        f = _font(s)
        w = d.textlength(text, font=f)
        d.text(((size - w) / 2, y), text, fill=(236, 232, 224), font=f)
        y += s + 18
    return cv2.cvtColor(np.asarray(pil), cv2.COLOR_RGB2BGR)


def render(frames: list[Frame], dest: Path, size: int = 1080, crf: int = 20, fps: int = FPS,
           crossfade: int = 2) -> dict:
    """Write frames (with short crossfades) and encode an MP4. Returns metadata."""
    if not frames:
        raise ValueError("no frames")
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="sfe-film-") as td:
        n = 0
        prev = None
        for fr in frames:
            cur = overlay(fr.image, fr.caption, fr.subcaption, size)
            if prev is not None and crossfade > 0:
                for k in range(1, crossfade + 1):
                    a = k / (crossfade + 1)
                    blend = cv2.addWeighted(prev, 1 - a, cur, a, 0)
                    cv2.imwrite(str(Path(td) / f"{n:06d}.jpg"), blend, [cv2.IMWRITE_JPEG_QUALITY, 93])
                    n += 1
            for _ in range(max(1, fr.hold)):
                cv2.imwrite(str(Path(td) / f"{n:06d}.jpg"), cur, [cv2.IMWRITE_JPEG_QUALITY, 93])
                n += 1
            prev = cur
        cmd = [ffmpeg_bin(), "-y", "-loglevel", "error", "-framerate", str(fps), "-i", str(Path(td) / "%06d.jpg"),
               "-c:v", "libx264", "-preset", "veryfast", "-crf", str(crf), "-pix_fmt", "yuv420p",
               "-movflags", "+faststart", "-r", str(fps), str(dest)]
        subprocess.run(cmd, check=True, timeout=3600)
    return {"frames": n, "duration_seconds": n / fps, "width": size, "height": size, "bytes": dest.stat().st_size}


def probe_duration(path: Path) -> float:
    ffprobe = shutil.which("ffprobe")
    if not ffprobe:
        raise RuntimeError("ffprobe is not installed")
    out = subprocess.run([ffprobe, "-v", "error", "-show_entries", "format=duration", "-of",
                          "default=noprint_wrappers=1:nokey=1", str(path)], capture_output=True, text=True,
                         check=True, timeout=60)
    return float(out.stdout.strip())
