"use server";

import { redirect } from "next/navigation";

import { enqueue, one, tx } from "@/lib/admin/db";
import { DUMMY_HASH, verifyPassword } from "@/lib/admin/password";
import { endSession, requireAdmin, startSession } from "@/lib/admin/session";

export type FormState = { ok?: string; error?: string; email?: string } | null;

const LOCK_AFTER = 5;
const LOCK_MINUTES = 15;

// ── Sign in / out ─────────────────────────────────────────────────────────────────
export async function login(_: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const anyUser = await one<{ n: number }>("select count(*)::int as n from archive.admin_users");
  if (!anyUser?.n) {
    return { error: "No admin account exists yet. On the server, run: sfe admin set-user you@example.com" };
  }
  const user = await one<{ id: string; password_hash: string; failed_logins: number; locked_until: Date | null }>(
    "select id, password_hash, failed_logins, locked_until from archive.admin_users where email = $1", [email]);
  if (user?.locked_until && user.locked_until > new Date()) {
    return { email, error: `Too many attempts. Try again after ${user.locked_until.toLocaleTimeString("en-GB")}.` };
  }
  const ok = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) {
    if (user) {
      await tx("login", (c) => c.query(
        `update archive.admin_users set failed_logins = failed_logins + 1,
           locked_until = case when failed_logins + 1 >= $2 then now() + make_interval(mins => $3) else locked_until end
         where id = $1`, [user.id, LOCK_AFTER, LOCK_MINUTES]));
    }
    return { email, error: "Email or password is incorrect." };
  }
  await tx(email, (c) => c.query(
    "update archive.admin_users set failed_logins = 0, locked_until = null, last_login_at = now() where id = $1", [user.id]));
  await startSession(email);
  redirect("/admin");
}

export async function logout() {
  await endSession();
  redirect("/admin/login");
}

// ── Corrections ───────────────────────────────────────────────────────────────────
type Field = "day_number" | "capture_date" | "caption_display" | "approval";

function parseValue(field: Field, raw: string): unknown {
  if (field === "day_number") {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 100000) throw new Error("Day number must be a whole number of 1 or more.");
    return n;
  }
  if (field === "capture_date") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(`${raw}T00:00:00Z`))) {
      throw new Error("Date must look like 2026-10-25.");
    }
    return raw;
  }
  if (field === "approval") return true;
  return raw;
}

async function recordCorrection(actor: string, photoId: string, field: Field, value: unknown, reason: string,
                                warningId?: number) {
  await tx(actor, async (c) => {
    const prev = await c.query<{ id: string }>(
      "select id from archive.date_overrides where photo_id = $1 and field = $2 and superseded_at is null", [photoId, field]);
    const ins = await c.query<{ id: string }>(
      `insert into archive.date_overrides (photo_id, field, value, reason, created_by, warning_id)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [photoId, field, JSON.stringify(value), reason, actor, warningId ?? null]);
    if (prev.rows[0]) {
      await c.query("update archive.date_overrides set superseded_at = now(), superseded_by = $2 where id = $1",
        [prev.rows[0].id, ins.rows[0].id]);
    }
    if (field !== "caption_display") {
      await c.query(`update archive.photos set visibility = 'public', visibility_reason = $2, updated_at = now()
                     where id = $1 and visibility = 'pending'`, [photoId, `approved by ${actor}`]);
    }
    await enqueue(c, "reanalyze", {}, "reanalyze");
    await enqueue(c, "publish_site", {}, "publish_site");
  });
}

export async function correctPhoto(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const photoId = String(form.get("photo_id"));
  const field = String(form.get("field")) as Field;
  const reason = String(form.get("reason") ?? "").trim();
  if (!["day_number", "capture_date", "caption_display", "approval"].includes(field)) return { error: "Unknown field." };
  if (!reason) return { error: "Please give a short reason; it is kept in the history." };
  try {
    await recordCorrection(admin.email, photoId, field, parseValue(field, String(form.get("value") ?? "").trim()), reason);
  } catch (e) {
    return { error: (e as Error).message };
  }
  return { ok: "Saved. The archive re-checks the chronology within a minute." };
}

export async function applySuggestion(form: FormData) {
  const admin = await requireAdmin();
  const id = Number(form.get("warning_id"));
  const w = await one<{ id: number; photo_ids: string[]; suggestion: { action: string; value: unknown; reason: string } | null; status: string }>(
    "select id, photo_ids, suggestion, status from archive.chronology_warnings where id = $1", [id]);
  if (!w || !w.suggestion || w.status !== "open") redirect("/admin/review");
  const field: Field = w.suggestion.action === "set_day_number" ? "day_number" : "capture_date";
  await recordCorrection(admin.email, w.photo_ids[0], field, w.suggestion.value, `Accepted suggestion: ${w.suggestion.reason}`, w.id);
  await tx(admin.email, (c) => c.query(
    `update archive.chronology_warnings set status = 'resolved', resolved_at = now(), resolved_by = $2,
       resolution = $3 where id = $1`, [id, admin.email, `Applied: ${field} = ${String(w.suggestion!.value)}`]));
  redirect("/admin/review");
}

export async function resolveWarning(form: FormData) {
  const admin = await requireAdmin();
  const id = Number(form.get("warning_id"));
  const status = String(form.get("status")) === "dismissed" ? "dismissed" : "resolved";
  const note = String(form.get("note") ?? "").trim() || (status === "dismissed" ? "Dismissed: correct as recorded." : "Resolved.");
  await tx(admin.email, (c) => c.query(
    `update archive.chronology_warnings set status = $2, resolved_at = now(), resolved_by = $3, resolution = $4
     where id = $1 and status = 'open'`, [id, status, admin.email, note]));
  redirect(String(form.get("back") ?? "/admin/review"));
}

export async function setVisibility(form: FormData) {
  const admin = await requireAdmin();
  const photoId = String(form.get("photo_id"));
  const visibility = String(form.get("visibility"));
  if (!["public", "hidden"].includes(visibility)) redirect(`/admin/photos/${photoId}`);
  const reason = String(form.get("reason") ?? "").trim() || `${visibility === "hidden" ? "Hidden" : "Approved"} by ${admin.email}`;
  await tx(admin.email, async (c) => {
    await c.query("update archive.photos set visibility = $2, visibility_reason = $3, updated_at = now() where id = $1",
      [photoId, visibility, reason]);
    if (visibility === "public") {
      const has = await c.query("select 1 from archive.date_overrides where photo_id = $1 and field = 'approval' and superseded_at is null", [photoId]);
      if (!has.rowCount) {
        await c.query(`insert into archive.date_overrides (photo_id, field, value, reason, created_by)
                       values ($1, 'approval', 'true', $2, $3)`, [photoId, reason, admin.email]);
      }
    }
    await enqueue(c, "reanalyze", {}, "reanalyze");
    await enqueue(c, "publish_site", {}, "publish_site");
  });
  redirect(`/admin/photos/${photoId}`);
}

// ── Jobs ──────────────────────────────────────────────────────────────────────────
const ALLOWED_JOBS = new Set([
  "regenerate_all_variants", "refresh_composites", "render_films", "reanalyze", "publish_site", "collect_drive",
  "drive_check", "drive_list_folders", "notify_test", "reprocess_photo",
]);

export async function requestJob(form: FormData) {
  const admin = await requireAdmin();
  const kind = String(form.get("kind"));
  if (!ALLOWED_JOBS.has(kind)) redirect("/admin/processing");
  const payload: Record<string, unknown> = {};
  for (const [k, v] of form.entries()) {
    if (k.startsWith("p_")) payload[k.slice(2)] = v === "true" ? true : v;
  }
  await tx(admin.email, (c) => enqueue(c, kind, payload, kind === "reprocess_photo" ? `reprocess:${payload.photo_id}` : kind));
  redirect(String(form.get("back") ?? "/admin/processing"));
}

export async function retryJob(form: FormData) {
  const admin = await requireAdmin();
  await tx(admin.email, (c) => c.query(
    "update archive.processing_jobs set status = 'queued', run_after = now() where id = $1 and status in ('failed', 'dead')",
    [Number(form.get("job_id"))]));
  redirect("/admin/processing");
}

export async function retryCollectorFile(form: FormData) {
  const admin = await requireAdmin();
  await tx(admin.email, async (c) => {
    await c.query("update archive.collector_files set status = 'seen', attempts = 0 where drive_file_id = $1", [String(form.get("file_id"))]);
    await enqueue(c, "collect_drive", { force: true }, "collect_drive");
  });
  redirect("/admin/imports");
}

// ── Settings ──────────────────────────────────────────────────────────────────────
export async function saveSettings(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const updates: [string, unknown][] = [];
  try {
    const folder = String(form.get("drive_folder_id") ?? "").trim();
    const m = folder.match(/folders\/([A-Za-z0-9_-]+)/);
    updates.push(["drive_folder_id", folder ? (m ? m[1] : folder) : null]);
    const interval = Number(form.get("poll_interval_hours"));
    if (!(interval >= 1 && interval <= 168)) throw new Error("Polling interval must be between 1 and 168 hours.");
    updates.push(["poll_interval_hours", interval]);
    const email = String(form.get("notify_email") ?? "").trim();
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("That e-mail address does not look right.");
    const events = ["import", "review", "failure"].filter((e) => form.get(`on_${e}`) === "on");
    updates.push(["notifications", { email: email || null, telegram_chat_id: String(form.get("telegram_chat_id") ?? "").trim() || null, on: events }]);
    updates.push(["auto_publish_verified", form.get("auto_publish_verified") === "on"]);
    const threshold = Number(form.get("similar_hash_threshold"));
    if (!(threshold >= 0 && threshold <= 16)) throw new Error("Similarity threshold must be between 0 and 16.");
    updates.push(["similar_hash_threshold", threshold]);
    updates.push(["site_title", String(form.get("site_title") ?? "").trim() || "SAME.FACE.EVERYDAY"]);
    updates.push(["about_text", String(form.get("about_text") ?? "")]);
    const start = String(form.get("start_date") ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) throw new Error("Start date must look like 2026-01-01.");
    updates.push(["start_date", start]);
    const tz = String(form.get("timezone") ?? "").trim();
    try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { throw new Error(`Unknown time zone "${tz}".`); }
    updates.push(["timezone", tz]);
  } catch (e) {
    return { error: (e as Error).message };
  }
  await tx(admin.email, async (c) => {
    const before = await c.query<{ key: string; value: unknown }>("select key, value from archive.project_settings where key in ('start_date', 'timezone')");
    for (const [key, value] of updates) {
      await c.query("update archive.project_settings set value = $2, updated_by = $3 where key = $1",
        [key, JSON.stringify(value), admin.email]);
    }
    const changed = before.rows.some((r) => JSON.stringify(r.value) !== JSON.stringify(updates.find(([k]) => k === r.key)?.[1]));
    if (changed) await enqueue(c, "reanalyze", {}, "reanalyze");
    await enqueue(c, "publish_site", {}, "publish_site");
  });
  return { ok: "Settings saved." };
}
