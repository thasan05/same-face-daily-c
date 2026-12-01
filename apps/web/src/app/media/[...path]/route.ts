import { readFile, stat } from "node:fs/promises";
import path from "node:path";

/**
 * Serves the public bucket from a local folder (SFE_PUBLIC_DIR) for development and
 * self-hosting. In production the site points NEXT_PUBLIC_MEDIA_BASE_URL at the R2 bucket
 * and this route returns 404.
 */
const TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".avif": "image/avif",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".json": "application/json",
};

export async function GET(_req: Request, ctx: RouteContext<"/media/[...path]">) {
  const root = process.env.SFE_PUBLIC_DIR;
  if (!root) return new Response("Not found", { status: 404 });
  const { path: parts } = await ctx.params;
  const base = path.resolve(root);
  const file = path.resolve(base, ...parts);
  if (!file.startsWith(base + path.sep)) return new Response("Not found", { status: 404 });
  try {
    const info = await stat(file);
    if (!info.isFile()) return new Response("Not found", { status: 404 });
    const body = await readFile(file);
    const immutable = parts[0] === "photos" || parts[0] === "artifacts";
    return new Response(new Uint8Array(body), {
      headers: {
        "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
        "cache-control": immutable ? "public, max-age=31536000, immutable" : "public, max-age=60",
        "content-length": String(info.size),
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
