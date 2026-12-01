import { AwsClient } from "aws4fetch";
import { readFile } from "node:fs/promises";
import path from "node:path";

import { getAdmin } from "@/lib/admin/session";

/**
 * Owner-only access to private objects (display variants of unpublished photos, originals).
 * Local folder (SFE_PRIVATE_DIR) in development; Cloudflare R2 with a READ-ONLY token in production
 * (ADMIN_R2_ENDPOINT, ADMIN_R2_BUCKET, ADMIN_R2_ACCESS_KEY_ID, ADMIN_R2_SECRET_ACCESS_KEY).
 */
const ALLOWED = /^(photos|originals|aligned)\/[A-Za-z0-9._/-]+$/;
const TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".avif": "image/avif", ".webp": "image/webp", ".png": "image/png" };

export async function GET(_req: Request, ctx: RouteContext<"/admin/media/[...key]">) {
  if (!(await getAdmin())) return new Response("Unauthorized", { status: 401 });
  const key = (await ctx.params).key.join("/");
  if (!ALLOWED.test(key) || key.includes("..")) return new Response("Not found", { status: 404 });
  const headers = { "content-type": TYPES[path.extname(key)] ?? "application/octet-stream", "cache-control": "private, max-age=3600" };

  const dir = process.env.SFE_PRIVATE_DIR;
  if (dir) {
    try {
      return new Response(new Uint8Array(await readFile(path.join(path.resolve(dir), key))), { headers });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  }
  const { ADMIN_R2_ENDPOINT: ep, ADMIN_R2_BUCKET: bucket, ADMIN_R2_ACCESS_KEY_ID: id, ADMIN_R2_SECRET_ACCESS_KEY: secret } = process.env;
  if (!ep || !bucket || !id || !secret) return new Response("Private storage is not configured", { status: 503 });
  const r2 = new AwsClient({ accessKeyId: id, secretAccessKey: secret, service: "s3", region: "auto" });
  const res = await r2.fetch(`${ep.replace(/\/$/, "")}/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`);
  if (!res.ok) return new Response("Not found", { status: res.status === 404 ? 404 : 502 });
  return new Response(res.body, { headers });
}
