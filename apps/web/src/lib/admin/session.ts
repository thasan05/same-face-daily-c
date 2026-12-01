import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";

export const COOKIE = "sfe_admin";
const MAX_AGE = 60 * 60 * 12; // 12 hours

function secret(): Buffer {
  const s = process.env.ADMIN_SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("ADMIN_SESSION_SECRET must be set (at least 32 characters)");
  return Buffer.from(s);
}

export function sign(email: string, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify({ e: email, x: Math.floor(now / 1000) + MAX_AGE })).toString("base64url");
  const mac = createHmac("sha256", secret()).update(payload).digest("base64url");
  return `${payload}.${mac}`;
}

export function verify(token: string | undefined, now = Date.now()): { email: string } | null {
  if (!token) return null;
  const [payload, mac] = token.split(".");
  if (!payload || !mac) return null;
  const expected = createHmac("sha256", secret()).update(payload).digest();
  const given = Buffer.from(mac, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const { e, x } = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (typeof e !== "string" || typeof x !== "number" || x * 1000 < now) return null;
    return { email: e };
  } catch {
    return null;
  }
}

export async function getAdmin(): Promise<{ email: string } | null> {
  await connection(); // request-time: the session expiry is checked against the current time
  return verify((await cookies()).get(COOKIE)?.value);
}

/** Every admin page and server action calls this; it never trusts the client. */
export async function requireAdmin(): Promise<{ email: string }> {
  const admin = await getAdmin();
  if (!admin) redirect("/admin/login");
  return admin;
}

export async function startSession(email: string) {
  (await cookies()).set(COOKIE, sign(email), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/admin",
    maxAge: MAX_AGE,
  });
}

export async function endSession() {
  (await cookies()).set(COOKIE, "", { path: "/admin", maxAge: 0 });
}
