import { AwsClient } from "aws4fetch";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { getAdmin } from "@/lib/admin/session";
import { MEDIA_BASE } from "@/lib/media";

/**
 * Owner-only access to stored images (variants of unpublished photos, aligned faces, originals).
 *
 * Each display variant is stored once: in the private bucket while a photo is unpublished, in the
 * public bucket once it is published. So a key that is not in private storage falls back to the
 * public copy.
 *
 * Development: local folders (SFE_PRIVATE_DIR, then SFE_PUBLIC_DIR).
 * Production: any S3-compatible store (Supabase Storage, Cloudflare R2, …) via
 *   ADMIN_S3_ENDPOINT, ADMIN_S3_REGION, ADMIN_S3_BUCKET, ADMIN_S3_ACCESS_KEY_ID, ADMIN_S3_SECRET_ACCESS_KEY
 * (the older ADMIN_R2_* names are still read).
 */
const ALLOWED = /^(photos|originals|aligned)\/[A-Za-z0-9._/-]+$/;
const TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".avif": "image/avif", ".webp": "image/webp", ".png": "image/png" };

const env = (name: string) => process.env[`ADMIN_S3_${name}`] ?? process.env[`ADMIN_R2_${name}`];

export async function GET(_req: Request, ctx: RouteContext<"/admin/media/[...key]">) {
  if (!(await getAdmin())) return new Response("Unauthorized", { status: 401 });
  const key = (await ctx.params).key.join("/");
  if (!ALLOWED.test(key) || key.includes("..")) return new Response("Not found", { status: 404 });
  const headers = { "content-type": TYPES[path.extname(key)] ?? "application/octet-stream", "cache-control": "private, max-age=3600" };

  const privateDir = process.env.SFE_PRIVATE_DIR;
  if (privateDir) {
    for (const dir of [privateDir, process.env.SFE_PUBLIC_DIR]) {
      if (!dir) continue;
      try {
        return new Response(new Uint8Array(await readFile(path.join(path.resolve(dir), key))), { headers });
      } catch {
        /* try the next folder */
      }
    }
    return new Response("Not found", { status: 404 });
  }

  const ep = env("ENDPOINT"), bucket = env("BUCKET"), id = env("ACCESS_KEY_ID"), secret = env("SECRET_ACCESS_KEY");
  if (!ep || !bucket || !id || !secret) return new Response("Private storage is not configured", { status: 503 });
  const s3 = new AwsClient({ accessKeyId: id, secretAccessKey: secret, service: "s3", region: env("REGION") ?? "auto" });
  const encoded = key.split("/").map(encodeURIComponent).join("/");
  const res = await s3.fetch(`${ep.replace(/\/$/, "")}/${bucket}/${encoded}`);
  if (res.ok) return new Response(res.body, { headers });
  // Supabase answers a missing object with 400 or 404; R2 with 404.
  if ((res.status === 404 || res.status === 400) && key.startsWith("photos/") && MEDIA_BASE.startsWith("http")) {
    return Response.redirect(`${MEDIA_BASE}/${encoded}`, 302);
  }
  return new Response("Not found", { status: res.status === 404 || res.status === 400 ? 404 : 502 });
}
