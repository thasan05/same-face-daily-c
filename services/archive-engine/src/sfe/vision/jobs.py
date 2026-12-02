"""Vision/video job handlers.

face_analysis       per photo: detect, fit, store aligned frame (private) + analysis row
refresh_composites  rolling 7/30/60/90-day averages, monthly + annual composites, contact sheets
render_films        full timelapse + one documentary film per year

All outputs are incremental: each artifact records a hash of its exact inputs, and is only
re-rendered when that set changes (new photos, corrections, re-alignment).
"""
from __future__ import annotations

import calendar
import datetime as dt
import hashlib
import json
import logging
import tempfile
from collections import OrderedDict, defaultdict
from pathlib import Path

import cv2
import numpy as np

from .. import BRAND
from ..db import jsonb
from ..jobs import JobContext, enqueue, handler
from ..storage import IMMUTABLE_CACHE
from . import composite as C
from . import face as F
from . import film as FILM

log = logging.getLogger(__name__)

ROLLING_WINDOWS = (7, 30, 60, 90)
ROLLING_SIZE = 768
COMPOSITE_SIZE = 1024
_DETECTOR: F.Detector | None = None


def detector() -> F.Detector:
    global _DETECTOR
    if _DETECTOR is None:
        _DETECTOR = F.Detector()
    return _DETECTOR


def aligned_key(photo_id: str) -> str:
    return f"aligned/v{F.ALIGN_VERSION}/{photo_id}.jpg"


# ── per-photo analysis ──────────────────────────────────────────────────────────────
@handler("face_analysis")
def face_analysis(ctx: JobContext, payload: dict) -> dict:
    pid = payload["photo_id"]
    conn = ctx.conn
    if not payload.get("force") and conn.execute(
            "select 1 from archive.face_analyses where photo_id = %s and detector_version = %s",
            (pid, F.DETECTOR_VERSION)).fetchone():
        return {"skipped": "already analysed"}
    row = conn.execute("select original_storage_key from archive.photos where id = %s", (pid,)).fetchone()
    img = F.decode(ctx.storage.get_bytes("private", row["original_storage_key"]))
    a = F.analyse(detector(), img)
    quality: dict = {"reasons": a.reasons, "residual": a.residual}
    if a.transform is not None and a.status == "ok":
        aligned = F.warp(img, a.transform)
        quality["l_mean"], quality["l_std"] = C.luminance_stats(aligned)
        ctx.storage.put_bytes("private", aligned_key(pid), F.encode_jpeg(aligned, 92), overwrite=True)
        enqueue(conn, "face_crops", {"photo_id": pid, "force": True}, dedupe_key=f"face_crops:{pid}", priority=65)
    f = a.face
    conn.execute("""
        insert into archive.face_analyses (photo_id, detector, detector_version, status, face_count, score, bbox,
                                           landmarks, roll_deg, inter_ocular_px, transform, quality)
        values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        on conflict (photo_id, detector_version) do update set status = excluded.status,
          face_count = excluded.face_count, score = excluded.score, bbox = excluded.bbox,
          landmarks = excluded.landmarks, roll_deg = excluded.roll_deg, inter_ocular_px = excluded.inter_ocular_px,
          transform = excluded.transform, quality = excluded.quality, created_at = now()
    """, (pid, F.DETECTOR, F.DETECTOR_VERSION, a.status, a.face_count, f.score if f else None,
          list(f.bbox) if f else None, f.landmarks.flatten().tolist() if f else None, a.roll_deg,
          a.interocular_px, a.transform.flatten().tolist() if a.transform is not None else None, jsonb(quality)))
    key = f"alignment_failed:{pid}"
    if a.status != "ok":
        conn.execute("""
            insert into archive.chronology_warnings (key, kind, photo_ids, message, details)
            values (%s, 'alignment_failed', array[%s]::uuid[], %s, %s)
            on conflict (key) do update set message = excluded.message, details = excluded.details,
              status = case when archive.chronology_warnings.status = 'obsolete' then 'open'
                            else archive.chronology_warnings.status end
        """, (key, pid, "Face alignment was rejected; this photo is left out of composites (it is still "
                        "shown in the archive). " + "; ".join(a.reasons), jsonb({"status": a.status})))
    else:
        conn.execute("""update archive.chronology_warnings set status = 'obsolete', resolved_at = now(),
                        resolved_by = 'system', resolution = 'Aligned successfully on re-analysis.'
                        where key = %s and status = 'open'""", (key,))
    return {"status": a.status, "reasons": a.reasons}


FACE_CROP_VERSION = 1
FACE_CROP_SIZES = (384, 768)


def _day_colours(aligned: np.ndarray) -> dict:
    """Two colours of the day, sampled from the aligned frame: what is worn (at the shoulders) and
    the wall behind (top corners inside the photo). Median, so a stray highlight doesn't count."""
    h, w = aligned.shape[:2]

    def med(region: np.ndarray) -> str | None:
        px = region.reshape(-1, 3)
        bg = np.array([0x1b, 0x18, 0x16])  # the warp's fill colour (BGR of #16181b)
        px = px[np.abs(px.astype(int) - bg).sum(axis=1) > 12]
        if len(px) < 50:
            return None
        b, g, r = np.median(px, axis=0).astype(int)
        return f"#{r:02x}{g:02x}{b:02x}"

    shoulders = np.concatenate([aligned[int(h * 0.84):int(h * 0.95), int(w * 0.06):int(w * 0.28)],
                                aligned[int(h * 0.84):int(h * 0.95), int(w * 0.72):int(w * 0.94)]], axis=1)
    return {"shirt": med(shoulders),
            "wall": med(aligned[int(h * 0.04):int(h * 0.16), int(w * 0.10):int(w * 0.30)])}


def _fill_outside(aligned: np.ndarray, wall: str | None) -> np.ndarray:
    """Alignment rotates the photo, leaving wedges of fill colour where the photo ends. For the
    round crops those wedges are painted in the day's own wall colour, with a soft seam."""
    fill = np.array([0x1b, 0x18, 0x16], np.int16)
    mask = (np.abs(aligned.astype(np.int16) - fill).sum(axis=2) <= 9).astype(np.uint8)
    if mask.sum() == 0:
        return aligned
    # only fill-coloured areas that touch the frame's edge (never dark clothing or hair)
    n, labels = cv2.connectedComponents(mask, connectivity=4)
    edge = set(np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))) - {0}
    mask = np.isin(labels, list(edge)).astype(np.uint8)
    if mask.sum() == 0:
        return aligned
    if wall:
        colour = np.array([int(wall[5:7], 16), int(wall[3:5], 16), int(wall[1:3], 16)], np.uint8)
    else:
        colour = np.median(aligned[mask == 0].reshape(-1, 3), axis=0).astype(np.uint8)
    out = aligned.copy()
    out[mask == 1] = colour
    band = cv2.dilate(mask, np.ones((9, 9), np.uint8)) - cv2.erode(mask, np.ones((9, 9), np.uint8))
    soft = cv2.GaussianBlur(out, (0, 0), 4)
    out[band == 1] = soft[band == 1]
    return out


@handler("face_crops")
def face_crops(ctx: JobContext, payload: dict) -> dict:
    """Small square crops of the aligned face (eyes always in the same place) for the public site's
    registered-face views, plus the day's colours. Stored like display variants: in the public bucket
    only while the photo is public (publish_site moves them)."""
    pid = payload["photo_id"]
    conn = ctx.conn
    fa = conn.execute("""select status from archive.face_analyses where photo_id = %s and detector_version = %s""",
                      (pid, F.DETECTOR_VERSION)).fetchone()
    if not fa or fa["status"] != "ok":
        return {"skipped": "no aligned face"}
    have = conn.execute("""select count(*) as n from archive.photo_assets where photo_id = %s and kind = 'face_crop'
                           and pipeline_version = %s""", (pid, FACE_CROP_VERSION)).fetchone()["n"]
    if have >= len(FACE_CROP_SIZES) and not payload.get("force"):
        return {"skipped": "already made"}
    aligned = F.decode(ctx.storage.get_bytes("private", aligned_key(pid)))
    colours = _day_colours(aligned)
    aligned = _fill_outside(aligned, colours.get("wall"))
    s = aligned.shape[0]
    inset = int(s * 0.06)  # trims the corners a strong head tilt rotates in
    square = aligned[inset:s - inset, inset:s - inset]
    public = conn.execute("select 1 from public_api.photos where id = %s", (pid,)).fetchone() is not None
    bucket = "public" if public else "private"
    old = conn.execute("""delete from archive.photo_assets where photo_id = %s and kind = 'face_crop'
                          returning storage_key, bucket""", (pid,)).fetchall()
    made = []
    for size in FACE_CROP_SIZES:
        img = cv2.resize(square, (size, size), interpolation=cv2.INTER_AREA)
        data = F.encode_jpeg(img, 82)
        sha = hashlib.sha256(data).hexdigest()
        key = f"photos/{pid}/face{size}-{sha[:10]}.jpg"
        ctx.storage.put_bytes(bucket, key, data, content_type="image/jpeg",
                              cache_control=IMMUTABLE_CACHE if bucket == "public" else None, overwrite=True)
        conn.execute("""insert into archive.photo_assets (photo_id, kind, variant, width, height, format, bytes,
                                                          sha256, bucket, storage_key, pipeline_version)
                        values (%s, 'face_crop', %s, %s, %s, 'jpeg', %s, %s, %s, %s, %s)""",
                     (pid, f"f{size}.jpg", size, size, len(data), sha, bucket, key, FACE_CROP_VERSION))
        made.append(key)
    for o in old:
        if o["storage_key"] not in made:
            ctx.storage.delete(o["bucket"], o["storage_key"])
    conn.execute("""update archive.face_analyses set quality = quality || %s
                    where photo_id = %s and detector_version = %s""",
                 (jsonb({"colours": colours}), pid, F.DETECTOR_VERSION))
    enqueue(conn, "publish_site", {}, dedupe_key="publish_site", priority=150)
    return {"made": len(made), "bucket": bucket, "colours": colours}


# ── inputs ─────────────────────────────────────────────────────────────────────────
def composite_inputs(conn) -> list[dict]:
    return conn.execute("""
        select p.id::text, p.day_number, p.capture_date, p.day_sequence, ph.width, ph.height,
               f.transform, f.quality
        from public_api.photos p
        join archive.photos ph on ph.id = p.id
        join archive.face_analyses f on f.photo_id = p.id and f.detector_version = %s and f.status = 'ok'
        order by p.day_number, p.day_sequence
    """, (F.DETECTOR_VERSION,)).fetchall()


def input_hash(kind: str, rows: list[dict], extra: dict | None = None) -> str:
    h = hashlib.sha256(f"{kind}|{C.COMPOSITE_VERSION}|{F.DETECTOR_VERSION}|{json.dumps(extra or {}, sort_keys=True)}"
                       .encode())
    for r in rows:
        h.update(f"{r['id']}:{r['day_number']}\n".encode())
    return h.hexdigest()


class AlignedCache:
    """LRU cache of aligned, exposure-normalised frames + coverage masks at a given size."""

    def __init__(self, storage, size: int, target: tuple[float, float] | None, capacity: int = 130):
        self.storage, self.size, self.target, self.capacity = storage, size, target, capacity
        self.items: OrderedDict[str, tuple[np.ndarray, np.ndarray]] = OrderedDict()

    def get(self, r: dict) -> tuple[np.ndarray, np.ndarray]:
        if r["id"] in self.items:
            self.items.move_to_end(r["id"])
            return self.items[r["id"]]
        img = F.decode(self.storage.get_bytes("private", aligned_key(r["id"])))
        if self.target:
            img = C.normalise(img, self.target)
        m = np.array(r["transform"], np.float32).reshape(2, 3)
        mask = F.coverage(m, r["width"], r["height"])
        if self.size != img.shape[0]:
            img = cv2.resize(img, (self.size, self.size), interpolation=cv2.INTER_AREA)
            mask = cv2.resize(mask, (self.size, self.size), interpolation=cv2.INTER_AREA)
        self.items[r["id"]] = (img, mask)
        if len(self.items) > self.capacity:
            self.items.popitem(last=False)
        return img, mask


def _target(rows) -> tuple[float, float] | None:
    vals = [(r["quality"] or {}).get("l_mean") for r in rows]
    stds = [(r["quality"] or {}).get("l_std") for r in rows]
    vals, stds = [v for v in vals if v], [s for s in stds if s]
    return (float(np.median(vals)), float(np.median(stds))) if vals else None


def _existing(conn, kind: str) -> dict[str, str]:
    rows = conn.execute("""select distinct on (period_key) period_key, input_hash from archive.artifacts
                           where kind = %s and status = 'ready' order by period_key, created_at desc""",
                        (kind,)).fetchall()
    return {r["period_key"]: r["input_hash"] for r in rows}


def save_artifact(ctx: JobContext, kind: str, period: str, rows: list[dict], ihash: str, data: bytes, ext: str,
                  params: dict, width: int, height: int, duration: float | None = None) -> str:
    key = f"artifacts/{kind}/{period.replace(':', '_')}/{ihash[:16]}.{ext}"
    ctype = {"jpg": "image/jpeg", "mp4": "video/mp4"}[ext]
    if not ctx.storage.exists("public", key):
        ctx.storage.put_bytes("public", key, data, content_type=ctype, cache_control=IMMUTABLE_CACHE)
    # Superseded outputs are rebuildable, so their files are removed to keep storage small.
    for old in ctx.conn.execute("""update archive.artifacts set status = 'superseded'
                                   where kind = %s and period_key = %s and status = 'ready' and input_hash <> %s
                                   returning storage_key""", (kind, period, ihash)).fetchall():
        if old["storage_key"] and old["storage_key"] != key:
            ctx.storage.delete("public", old["storage_key"])
    ctx.conn.execute("""
        insert into archive.artifacts (kind, period_key, params, input_photo_ids, input_hash, width, height,
                                       duration_seconds, bytes, sha256, storage_key, is_public, pipeline_version)
        values (%s,%s,%s,%s::uuid[],%s,%s,%s,%s,%s,%s,%s,true,%s)
        on conflict (kind, period_key, input_hash, pipeline_version) do update set status = 'ready',
          storage_key = excluded.storage_key
    """, (kind, period, jsonb(params), [r["id"] for r in rows], ihash, width, height, duration, len(data),
          hashlib.sha256(data).hexdigest(), key, C.COMPOSITE_VERSION))
    return key


# ── composites ─────────────────────────────────────────────────────────────────────
@handler("refresh_composites")
def refresh_composites(ctx: JobContext, payload: dict) -> dict:
    conn = ctx.conn
    pending = conn.execute("""select count(*) from archive.processing_jobs
                              where kind in ('face_analysis', 'variants') and status in ('queued', 'running')"""
                           ).fetchone()["count"]
    if pending and not payload.get("ignore_pending"):
        enqueue(conn, "refresh_composites", {}, dedupe_key="refresh_composites:waiting", priority=210,
                run_after=dt.datetime.now(dt.UTC) + dt.timedelta(minutes=3))
        return {"deferred": f"{pending} photo job(s) still running"}
    rows = composite_inputs(conn)
    if not rows:
        return {"skipped": "no aligned public photographs yet"}
    target = _target(rows)
    made = defaultdict(int)

    # Rolling averages
    days = [r["day_number"] for r in rows]
    existing = _existing(conn, "rolling_average")
    cache = AlignedCache(ctx.storage, ROLLING_SIZE, target)
    for w in ROLLING_WINDOWS:
        for d, idx in C.rolling_windows(days, w).items():
            sel = [rows[i] for i in idx]
            period = f"w{w}:d{d}"
            ih = input_hash("rolling_average", sel, {"w": w, "size": ROLLING_SIZE})
            if existing.get(period) == ih:
                continue
            img, _ = C.weighted_mean(cache.get(r) for r in sel)
            save_artifact(ctx, "rolling_average", period, sel, ih, F.encode_jpeg(img, 86), "jpg",
                          {"window": w, "day": d, "from_day": sel[0]["day_number"], "count": len(sel)},
                          ROLLING_SIZE, ROLLING_SIZE)
            made["rolling_average"] += 1

    # Monthly / annual composites + contact sheets
    by_month: dict[str, list[dict]] = defaultdict(list)
    by_year: dict[str, list[dict]] = defaultdict(list)
    for r in rows:
        by_month[r["capture_date"].strftime("%Y-%m")].append(r)
        by_year[str(r["capture_date"].year)].append(r)
    big = AlignedCache(ctx.storage, COMPOSITE_SIZE, target, capacity=8)
    for kind, groups in (("monthly_composite", by_month), ("annual_composite", by_year)):
        ex = _existing(conn, kind)
        for period, sel in groups.items():
            ih = input_hash(kind, sel, {"size": COMPOSITE_SIZE})
            if ex.get(period) == ih:
                continue
            img, _ = C.weighted_mean(big.get(r) for r in sel)
            save_artifact(ctx, kind, period, sel, ih, F.encode_jpeg(img, 90), "jpg",
                          {"count": len(sel), "from_day": sel[0]["day_number"], "to_day": sel[-1]["day_number"]},
                          COMPOSITE_SIZE, COMPOSITE_SIZE)
            made[kind] += 1

    ex = _existing(conn, "contact_sheet")
    for period, sel in list(by_month.items()) + list(by_year.items()):
        ih = input_hash("contact_sheet", sel, {"brand": BRAND})
        if ex.get(period) == ih:
            continue
        thumbs = []
        for r in sel:
            k = conn.execute("""select storage_key, bucket from archive.photo_assets where photo_id = %s
                                and kind = 'display' and variant = 'w320.jpg'
                                order by pipeline_version desc limit 1""", (r["id"],)).fetchone()
            if k is None:
                continue
            thumbs.append((F.decode(ctx.storage.get_bytes(k["bucket"], k["storage_key"])), f"DAY {r['day_number']}"))
        if not thumbs:
            continue
        if len(period) == 7:
            y, m = map(int, period.split("-"))
            title, cols, tile = f"{BRAND}  /  {calendar.month_name[m]} {y}", 7, 220
        else:
            title, cols, tile = f"{BRAND}  /  {period}", 19, 110
        sheet = C.contact_sheet(thumbs, columns=cols, tile=tile, title=title)
        save_artifact(ctx, "contact_sheet", period, sel, ih, F.encode_jpeg(sheet, 88), "jpg",
                      {"count": len(thumbs)}, sheet.shape[1], sheet.shape[0])
        made["contact_sheet"] += 1

    if made:
        enqueue(conn, "render_films", {}, dedupe_key="render_films", priority=250)
        enqueue(conn, "publish_site", {}, dedupe_key="publish_site", priority=150)
    return {"inputs": len(rows), "made": dict(made)}


# ── films ──────────────────────────────────────────────────────────────────────────
def _fmt_date(d: dt.date) -> str:
    return f"{d.day} {calendar.month_name[d.month]} {d.year}".upper()


@handler("render_films")
def render_films(ctx: JobContext, payload: dict) -> dict:
    conn = ctx.conn
    rows = composite_inputs(conn)
    if not rows:
        return {"skipped": "no inputs"}
    made = []
    with tempfile.TemporaryDirectory(prefix="sfe-films-") as td:
        def frame_for(r, hold, sub=True):
            img = F.decode(ctx.storage.get_bytes("private", aligned_key(r["id"])))
            return FILM.Frame(img, f"DAY {r['day_number']}", _fmt_date(r["capture_date"]) if sub else None, hold)

        # Complete timelapse (all years)
        ih = input_hash("timelapse", rows, {"v": FILM.FILM_VERSION})
        if _existing(conn, "timelapse").get("all") != ih:
            out = Path(td) / "timelapse.mp4"
            meta = FILM.render([frame_for(r, 4) for r in rows], out, size=1080, crossfade=2)
            save_artifact(ctx, "timelapse", "all", rows, ih, out.read_bytes(), "mp4",
                          {"days": len(rows), "fps": FILM.FPS}, 1080, 1080, meta["duration_seconds"])
            made.append("timelapse:all")

        # One documentary film per year
        years: dict[int, list[dict]] = defaultdict(list)
        for r in rows:
            years[r["capture_date"].year].append(r)
        monthly = {r["period_key"]: r for r in conn.execute(
            "select period_key, storage_key, params from public_api.artifacts where kind = 'monthly_composite'")}
        annual = {r["period_key"]: r for r in conn.execute(
            "select period_key, storage_key, params from public_api.artifacts where kind = 'annual_composite'")}
        for year, sel in sorted(years.items()):
            ih = input_hash("annual_film", sel, {"v": FILM.FILM_VERSION, "brand": BRAND, "monthly": sorted(
                k for k in monthly if k.startswith(str(year)))})
            if _existing(conn, "annual_film").get(str(year)) == ih:
                continue
            size = 1080
            frames = [FILM.Frame(FILM.title_card([(BRAND, 64), (str(year), 120),
                                                  ("one face, every day", 30)], size), hold=60)]
            current_month = None
            for r in sel:
                m = r["capture_date"].strftime("%Y-%m")
                if current_month and m != current_month and current_month in monthly:
                    frames.append(_composite_frame(ctx, monthly[current_month], current_month))
                current_month = m
                frames.append(frame_for(r, 5))
            if current_month in monthly:
                frames.append(_composite_frame(ctx, monthly[current_month], current_month))
            if str(year) in annual:
                a = annual[str(year)]
                frames.append(FILM.Frame(F.decode(ctx.storage.get_bytes("public", a["storage_key"])),
                                         f"{year}  /  COMPOSITE", f"AVERAGE OF {a['params']['count']} PHOTOGRAPHS", 96))
            span = f"Day {sel[0]['day_number']} to Day {sel[-1]['day_number']}"
            frames.append(FILM.Frame(FILM.title_card([(f"{len(sel)} photographs", 54), (span, 36),
                                                      ("@samefacedaily", 30)], size), hold=72))
            out = Path(td) / f"film-{year}.mp4"
            meta = FILM.render(frames, out, size=size, crossfade=3)
            save_artifact(ctx, "annual_film", str(year), sel, ih, out.read_bytes(), "mp4",
                          {"year": year, "count": len(sel), "in_progress": year == dt.date.today().year},
                          size, size, meta["duration_seconds"])
            made.append(f"annual_film:{year}")
    if made:
        enqueue(conn, "publish_site", {}, dedupe_key="publish_site", priority=150)
    return {"made": made}


def _composite_frame(ctx, art: dict, month: str) -> FILM.Frame:
    y, m = map(int, month.split("-"))
    img = F.decode(ctx.storage.get_bytes("public", art["storage_key"]))
    return FILM.Frame(img, f"{calendar.month_name[m].upper()} {y}  /  COMPOSITE",
                      f"AVERAGE OF {art['params']['count']} PHOTOGRAPHS", 36)
