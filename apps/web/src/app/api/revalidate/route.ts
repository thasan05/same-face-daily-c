import { revalidateTag } from "next/cache";
import { timingSafeEqual } from "node:crypto";

/** Called by the archive engine after it publishes a new manifest. */
export async function POST(req: Request) {
  const secret = process.env.SFE_REVALIDATE_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  const given = Buffer.from(auth.replace(/^Bearer /, ""));
  const expected = Buffer.from(secret ?? "");
  if (!secret || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  revalidateTag("archive", "max");
  return Response.json({ revalidated: true, at: new Date().toISOString() });
}
