"""Job handlers for core archive work. Vision/video and Drive handlers register in their modules."""
from __future__ import annotations

import datetime as dt
import json
import logging
import urllib.request

from .chronology_service import reanalyze
from .db import jsonb
from .jobs import JobContext, enqueue, handler
from .processing import variants as V
from .storage import IMMUTABLE_CACHE, SHORT_CACHE

log = logging.getLogger(__name__)


@handler("variants")
def make_photo_variants(ctx: JobContext, payload: dict) -> dict:
    pid = payload["photo_id"]
    row = ctx.conn.execute("select original_storage_key from archive.photos where id = %s", (pid,)).fetchone()
    if row is None:
        raise LookupError(f"photo {pid} not found")
    existing = ctx.conn.execute("""select count(*) as n from archive.photo_assets where photo_id = %s
                                   and kind = 'display' and pipeline_version = %s""",
                                (pid, V.PIPELINE_VERSION)).fetchone()["n"]
    if existing and not payload.get("force"):
        return {"skipped": "variants already exist"}
    original = ctx.storage.get_bytes("private", row["original_storage_key"])
    variants, lqip = V.make_variants(original)
    for v in variants:
        key = V.variant_key(pid, v)
        if not ctx.storage.exists("public", key):
            ctx.storage.put_bytes("public", key, v.data, cache_control=IMMUTABLE_CACHE,
                                  content_type="image/jpeg" if v.format == "jpeg" else f"image/{v.format}")
        ctx.conn.execute("""
            insert into archive.photo_assets (photo_id, kind, variant, width, height, format, bytes, sha256,
                                              bucket, storage_key, pipeline_version)
            values (%s, 'display', %s, %s, %s, %s, %s, %s, 'public', %s, %s)
            on conflict (photo_id, kind, variant, pipeline_version) do update
              set storage_key = excluded.storage_key, sha256 = excluded.sha256, bytes = excluded.bytes
        """, (pid, v.variant, v.width, v.height, v.format, len(v.data), v.sha256, key, V.PIPELINE_VERSION))
    ctx.conn.execute("update archive.photos set lqip = %s where id = %s", (lqip, pid))
    enqueue(ctx.conn, "publish_site", {}, dedupe_key="publish_site", priority=150,
            run_after=dt.datetime.now(dt.UTC) + dt.timedelta(seconds=30))
    return {"variants": len(variants)}


@handler("reanalyze")
def reanalyze_job(ctx: JobContext, payload: dict) -> dict:
    result = reanalyze(ctx.conn)
    enqueue(ctx.conn, "publish_site", {}, dedupe_key="publish_site", priority=150)
    return result


@handler("reprocess_photo")
def reprocess_photo(ctx: JobContext, payload: dict) -> dict:
    pid = payload["photo_id"]
    enqueue(ctx.conn, "variants", {"photo_id": pid, "force": True}, dedupe_key=f"variants:{pid}", priority=40)
    enqueue(ctx.conn, "face_analysis", {"photo_id": pid, "force": True}, dedupe_key=f"face:{pid}", priority=45)
    return {"queued": ["variants", "face_analysis"]}


@handler("regenerate_all_variants")
def regenerate_all(ctx: JobContext, payload: dict) -> dict:
    rows = ctx.conn.execute("select id::text from archive.photos where media_kind = 'image'").fetchall()
    for r in rows:
        enqueue(ctx.conn, "variants", {"photo_id": r["id"], "force": True}, dedupe_key=f"variants:{r['id']}",
                priority=300)
    return {"queued": len(rows)}


def build_manifest(conn) -> dict:
    stats = conn.execute("select * from public_api.stats").fetchone()
    photos = conn.execute("""select id::text, day_number, capture_date, caption, published_at, width, height,
                                    day_sequence, day_count, lqip
                             from public_api.photos order by day_number, day_sequence""").fetchall()
    assets = conn.execute("""select photo_id::text, variant, width, height, format, storage_key
                             from public_api.photo_assets where kind = 'display'""").fetchall()
    by_photo: dict[str, list] = {}
    for a in assets:
        by_photo.setdefault(a["photo_id"], []).append(
            {"variant": a["variant"], "w": a["width"], "h": a["height"], "format": a["format"],
             "key": a["storage_key"]})
    artifacts = conn.execute("select * from public_api.artifacts order by kind, period_key").fetchall()
    return {
        "schema": "sfe-manifest/1",
        "generated_at": dt.datetime.now(dt.UTC).isoformat(),
        "stats": stats,
        "photos": [{**p, "assets": by_photo.get(p["id"], [])} for p in photos],
        "artifacts": artifacts,
    }


@handler("publish_site")
def publish_site(ctx: JobContext, payload: dict) -> dict:
    """Write the portable public manifest and ask the website to revalidate."""
    manifest = build_manifest(ctx.conn)
    data = json.dumps(manifest, default=str, ensure_ascii=False, separators=(",", ":")).encode()
    ctx.storage.put_bytes("public", "manifest/v1/archive.json", data, content_type="application/json",
                          cache_control=SHORT_CACHE, overwrite=True)
    revalidated = None
    s = ctx.settings
    url = getattr(s, "site_revalidate_url", None)
    if url and getattr(s, "revalidate_secret", None):
        if not url.startswith("https://") and not url.startswith("http://localhost"):
            raise ValueError("SFE_SITE_REVALIDATE_URL must be https")
        req = urllib.request.Request(  # noqa: S310 - scheme checked above
            url, data=json.dumps({"tags": ["archive"]}).encode(), method="POST",
            headers={"content-type": "application/json", "authorization": f"Bearer {s.revalidate_secret}"})
        with urllib.request.urlopen(req, timeout=20) as resp:  # noqa: S310 - scheme checked above
            revalidated = resp.status
    ctx.conn.execute("""insert into archive.project_settings (key, value, description) values
                        ('last_published_at', %s, 'When the public manifest was last written.')
                        on conflict (key) do update set value = excluded.value""",
                     (jsonb(manifest["generated_at"]),))
    return {"photos": len(manifest["photos"]), "bytes": len(data), "revalidate_status": revalidated}
