import Link from "next/link";

import { Badge, PageTitle, Thumb, button, input, primary } from "@/components/admin/ui";
import { q } from "@/lib/admin/db";
import { requireAdmin } from "@/lib/admin/session";

import { applySuggestion, resolveWarning } from "../../actions";

// The admin reads the session on every request; opt out of instant-navigation validation.
export const instant = false;

type Warning = {
  id: number; kind: string; day_number: number | null; message: string; details: Record<string, unknown>;
  suggestion: { action: string; value: unknown; reason: string } | null; photo_ids: string[]; created_at: string;
};
type PhotoRow = { id: string; day_number: number | null; capture_date: string | null; original_caption: string | null;
  published_at: string | null; visibility: string; verification: string; thumb: string | null };

const TITLES: Record<string, string> = {
  date_mismatch: "Caption date does not match the day number",
  duplicate_day: "Day number used more than once",
  duplicate_date: "Same date with different day numbers",
  unparsed_caption: "Caption not recognised",
  missing_day: "Missing days",
  caption_changed: "Caption edited on Instagram",
  identity_conflict: "Possible duplicate or changed file",
  similar_photo: "Very similar photographs",
  alignment_failed: "Face could not be aligned",
};
const ORDER = ["date_mismatch", "duplicate_day", "unparsed_caption", "duplicate_date", "identity_conflict", "caption_changed",
  "similar_photo", "alignment_failed", "missing_day"];

export default async function Review() {
  await requireAdmin();
  const warnings = await q<Warning>(
    `select id, kind, day_number, message, details, suggestion, photo_ids::text[] as photo_ids, created_at
     from archive.chronology_warnings where status = 'open' order by day_number nulls last, id`);
  const ids = [...new Set(warnings.flatMap((w) => w.photo_ids))];
  const photos = ids.length ? await q<PhotoRow>(
    `select c.id::text, c.day_number, c.capture_date::text, c.original_caption, c.published_at, c.visibility, c.verification,
       (select storage_key from archive.photo_assets a where a.photo_id = c.id and a.variant = 'w320.jpg'
        order by pipeline_version desc limit 1) as thumb
     from archive.photo_chronology c where c.id = any($1::uuid[])`, [ids]) : [];
  const byId = new Map(photos.map((p) => [p.id, p]));
  const groups = ORDER.map((k) => [k, warnings.filter((w) => w.kind === k)] as const).filter(([, l]) => l.length);

  return (
    <div>
      <PageTitle aside={<span className="text-caption text-silver">{warnings.length} open item(s)</span>}>Review</PageTitle>
      {groups.length === 0 && <p className="mt-8 text-silver">Nothing needs review. Every photograph matches its day number and date.</p>}
      {groups.map(([kind, list]) => (
        <section key={kind} id={kind} className="mt-10">
          <h2 className="text-lede">{TITLES[kind] ?? kind} <span className="text-silver">({list.length})</span></h2>
          {kind === "missing_day" ? (
            <div className="mt-3">
              <p className="text-caption text-silver">
                No photograph is labelled with these day numbers. If a photograph above fills the gap, accept its suggestion.
                Otherwise dismiss the day to confirm it has no photograph.
              </p>
              <ul className="mt-3 flex flex-wrap gap-3">
                {list.map((w) => (
                  <li key={w.id} className="flex items-baseline gap-2 border border-rebate px-3 py-2">
                    <span className="numeral text-2xl">{w.day_number}</span>
                    <span className="text-caption text-silver">{String(w.details.expected_date ?? "")}</span>
                    <form action={resolveWarning}>
                      <input type="hidden" name="warning_id" value={w.id} />
                      <input type="hidden" name="status" value="dismissed" />
                      <input type="hidden" name="note" value="Confirmed: no photograph for this day." />
                      <button className="text-caption text-silver underline hover:text-paper">No photo that day</button>
                    </form>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <ul className="mt-4 space-y-6">
              {list.map((w) => (
                <li key={w.id} className="border border-rebate p-4">
                  <p>{w.message}</p>
                  <div className="mt-4 flex flex-wrap gap-6">
                    {w.photo_ids.map((pid) => {
                      const p = byId.get(pid);
                      if (!p) return null;
                      return (
                        <Link key={pid} href={`/admin/photos/${pid}`} className="flex gap-3 no-underline hover:opacity-85">
                          <Thumb k={p.thumb} alt={`Day ${p.day_number}`} size={120} />
                          <div className="text-caption">
                            <p className="numeral text-3xl">{p.day_number ?? "?"}</p>
                            <p className="mt-1 italic">“{p.original_caption}”</p>
                            <p className="text-silver">posted {p.published_at ? new Date(p.published_at).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" }) : "?"}</p>
                            <p className="mt-1 flex gap-1"><Badge>{p.visibility}</Badge><Badge>{p.verification.replace("_", " ")}</Badge></p>
                          </div>
                        </Link>
                      );
                    })}
                  </div>
                  {kind === "caption_changed" && (
                    <p className="mt-3 text-caption text-silver">Before: “{String(w.details.before)}” → after: “{String(w.details.after)}”</p>
                  )}
                  {w.suggestion && (
                    <div className="mt-4 border-l-2 border-edge pl-3">
                      <p className="text-caption">
                        Suggested: {w.suggestion.action === "set_day_number" ? `set the day number to ${String(w.suggestion.value)}` : `set the date to ${String(w.suggestion.value)}`}.
                        <span className="block text-silver">{w.suggestion.reason}</span>
                      </p>
                      <form action={applySuggestion} className="mt-2">
                        <input type="hidden" name="warning_id" value={w.id} />
                        <button className={primary}>Apply suggestion</button>
                      </form>
                    </div>
                  )}
                  <form action={resolveWarning} className="mt-4 flex flex-wrap items-end gap-3">
                    <input type="hidden" name="warning_id" value={w.id} />
                    <input type="hidden" name="back" value="/admin/review" />
                    <label className="min-w-64 flex-1 text-caption text-silver">
                      Note (optional)
                      <input name="note" className={input} placeholder="Why this is fine as it is" />
                    </label>
                    <button name="status" value="dismissed" className={button}>Keep as recorded</button>
                    <button name="status" value="resolved" className={button}>Mark resolved</button>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
