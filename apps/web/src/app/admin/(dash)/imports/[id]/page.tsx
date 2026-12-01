import Link from "next/link";
import { notFound } from "next/navigation";

import { Badge, PageTitle, Section, statusTone, when } from "@/components/admin/ui";
import { one, q } from "@/lib/admin/db";
import { requireAdmin } from "@/lib/admin/session";

// The admin reads the session on every request; opt out of instant-navigation validation.
export const instant = false;

export default async function ImportDetail(props: PageProps<"/admin/imports/[id]">) {
  await requireAdmin();
  const { id } = await props.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const imp = await one<{ id: string; source_name: string; status: string; error: string | null; report_markdown: string | null;
    counts: Record<string, number>; created_at: string; finished_at: string | null; display_offset_minutes: number | null;
    adapter: string | null }>("select * from archive.imports where id = $1", [id]);
  if (!imp) notFound();
  const records = await q<{ photo_id: string; original_caption: string | null; day_number: number | null; capture_date: string | null;
    parsing_status: string; parsing_confidence: string; first: boolean }>(
    `select s.photo_id::text, s.original_caption, s.day_number, s.capture_date::text, s.parsing_status, s.parsing_confidence,
            p.first_import_id = s.import_id as first
     from archive.source_records s join archive.photos p on p.id = s.photo_id
     where s.import_id = $1 order by s.day_number desc nulls first limit 1000`, [id]);
  const fresh = records.filter((r) => r.first);
  const unrecognised = records.filter((r) => r.parsing_status !== "parsed");

  return (
    <div>
      <PageTitle aside={<Link href="/admin/imports" className="text-caption underline">All imports</Link>}>{imp.source_name}</PageTitle>
      <p className="mt-4 flex flex-wrap items-baseline gap-3 text-caption">
        <Badge tone={statusTone(imp.status)}>{imp.status.replace("_", " ")}</Badge>
        <span className="text-silver">started {when(imp.created_at)}, finished {when(imp.finished_at)}</span>
        {imp.adapter && <span className="text-silver">{imp.adapter}, timestamps shown at UTC{(imp.display_offset_minutes ?? 0) >= 0 ? "+" : ""}{(imp.display_offset_minutes ?? 0) / 60}</span>}
      </p>
      {imp.error && <p className="mt-4 border-l-2 border-alert pl-3 text-alert">{imp.error}</p>}

      {unrecognised.length > 0 && (
        <Section title={`Captions not recognised (${unrecognised.length})`}>
          <ul className="space-y-1 text-caption">
            {unrecognised.map((r) => (
              <li key={r.photo_id}><Link href={`/admin/photos/${r.photo_id}`} className="underline">“{r.original_caption ?? "(no caption)"}”</Link> <span className="text-silver">{r.parsing_status}</span></li>
            ))}
          </ul>
        </Section>
      )}

      <Section title={`New in this export (${fresh.length})`}>
        {fresh.length === 0 ? <p className="text-silver">No new photographs; everything was already archived.</p> : (
          <table className="w-full text-caption">
            <tbody>
              {fresh.slice(0, 200).map((r) => (
                <tr key={r.photo_id} className="border-t border-rebate">
                  <td className="py-1.5 pr-3"><Link href={`/admin/photos/${r.photo_id}`} className="numeral text-xl no-underline">{r.day_number ?? "?"}</Link></td>
                  <td className="pr-3">{r.capture_date}</td>
                  <td className="pr-3 italic">“{r.original_caption}”</td>
                  <td className="text-right text-silver">{r.parsing_status} ({r.parsing_confidence})</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      {imp.report_markdown && (
        <Section title="Full report">
          <pre className="overflow-x-auto whitespace-pre-wrap border border-rebate p-4 font-serif text-caption text-silver">{imp.report_markdown}</pre>
        </Section>
      )}
    </div>
  );
}
