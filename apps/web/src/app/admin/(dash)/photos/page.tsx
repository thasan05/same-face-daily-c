import Link from "next/link";

import { Badge, PageTitle, Thumb, button, input, statusTone } from "@/components/admin/ui";
import { q } from "@/lib/admin/db";
import { requireAdmin } from "@/lib/admin/session";

// The admin reads the session on every request; opt out of instant-navigation validation.
export const instant = false;

const FILTERS: Record<string, string> = {
  all: "true",
  review: "c.verification = 'needs_review'",
  pending: "c.visibility = 'pending'",
  hidden: "c.visibility = 'hidden'",
  corrected: "c.has_corrections or c.owner_verified",
};

export default async function Photos(props: PageProps<"/admin/photos">) {
  await requireAdmin();
  const sp = await props.searchParams;
  const filter = typeof sp.f === "string" && sp.f in FILTERS ? sp.f : "all";
  const from = Number(sp.from) || null;
  const to = Number(sp.to) || null;
  const text = typeof sp.q === "string" ? sp.q.trim() : "";
  const rows = await q<{ id: string; day_number: number | null; capture_date: string | null; caption_display: string | null;
    visibility: string; verification: string; has_corrections: boolean; thumb: string | null }>(
    `select c.id::text, c.day_number, c.capture_date::text, c.caption_display, c.visibility, c.verification, c.has_corrections,
       (select storage_key from archive.photo_assets a where a.photo_id = c.id and a.variant = 'w320.jpg'
        order by pipeline_version desc limit 1) as thumb
     from archive.photo_chronology c
     where ${FILTERS[filter]}
       and ($1::int is null or c.day_number >= $1) and ($2::int is null or c.day_number <= $2)
       and ($3 = '' or c.caption_display ilike '%' || $3 || '%')
     order by c.day_number desc nulls first, c.published_at desc
     limit 500`, [from, to, text]);

  return (
    <div>
      <PageTitle aside={<span className="text-caption text-silver">{rows.length} shown</span>}>Photographs</PageTitle>
      <form className="mt-6 flex flex-wrap items-end gap-4">
        <label className="text-caption text-silver">Show
          <select name="f" defaultValue={filter} className={`${input} [color-scheme:dark]`}>
            <option value="all">All</option><option value="review">Needs review</option><option value="pending">Awaiting approval</option>
            <option value="hidden">Hidden</option><option value="corrected">Corrected by you</option>
          </select>
        </label>
        <label className="w-24 text-caption text-silver">From day<input name="from" inputMode="numeric" defaultValue={from ?? ""} className={input} /></label>
        <label className="w-24 text-caption text-silver">To day<input name="to" inputMode="numeric" defaultValue={to ?? ""} className={input} /></label>
        <label className="min-w-48 flex-1 text-caption text-silver">Caption contains<input name="q" defaultValue={text} className={input} /></label>
        <button className={button}>Filter</button>
      </form>
      <ul className="mt-8 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`/admin/photos/${r.id}`} className="flex gap-3 border border-rebate p-2 no-underline hover:border-silver">
              <Thumb k={r.thumb} alt={`Day ${r.day_number}`} size={88} />
              <div className="min-w-0 text-caption">
                <p className="flex items-baseline gap-2"><span className="numeral text-3xl">{r.day_number ?? "?"}</span><span className="text-silver">{r.capture_date}</span></p>
                <p className="truncate italic">{r.caption_display ?? "(no caption)"}</p>
                <p className="mt-1 flex flex-wrap gap-1">
                  <Badge tone={statusTone(r.visibility)}>{r.visibility}</Badge>
                  <Badge tone={statusTone(r.verification)}>{r.verification.replace("_", " ")}</Badge>
                  {r.has_corrections && <Badge>corrected</Badge>}
                </p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
