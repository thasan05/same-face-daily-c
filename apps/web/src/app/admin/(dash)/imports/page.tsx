import Link from "next/link";

import { Badge, PageTitle, Section, bytes, button, statusTone, when } from "@/components/admin/ui";
import { q } from "@/lib/admin/db";
import { requireAdmin } from "@/lib/admin/session";

import { requestJob, retryCollectorFile } from "../../actions";

// The admin reads the session on every request; opt out of instant-navigation validation.
export const instant = false;

export default async function Imports() {
  await requireAdmin();
  const [imports, files] = await Promise.all([
    q<{ id: string; source: string; source_name: string; status: string; error: string | null; created_at: string;
      finished_at: string | null; counts: Record<string, number>; coverage_from: string | null; coverage_to: string | null;
      full_history: boolean | null; source_bytes: number | null }>(
      "select * from archive.imports order by created_at desc limit 100"),
    q<{ drive_file_id: string; name: string; kind: string; status: string; attempts: number; last_error: string | null;
      last_seen_at: string; stable_polls: number; size_bytes: number | null; path: string | null }>(
      "select * from archive.collector_files order by first_seen_at desc limit 50"),
  ]);
  return (
    <div>
      <PageTitle aside={
        <form action={requestJob}>
          <input type="hidden" name="kind" value="collect_drive" /><input type="hidden" name="p_force" value="true" />
          <input type="hidden" name="back" value="/admin/imports" />
          <button className={button}>Check Google Drive now</button>
        </form>
      }>Imports</PageTitle>

      <Section title="Exports found in Google Drive">
        {files.length === 0 ? <p className="text-silver">Nothing found yet. New exports appear here within one polling interval of arriving in Drive.</p> : (
          <table className="w-full text-caption">
            <thead className="text-left text-silver"><tr><th className="py-1 pr-3 font-normal">File</th><th className="pr-3 font-normal">Status</th><th className="pr-3 font-normal">Size</th><th className="pr-3 font-normal">Last seen</th><th /></tr></thead>
            <tbody>
              {files.map((f) => (
                <tr key={f.drive_file_id} className="border-t border-rebate align-top">
                  <td className="py-2 pr-3">{f.path ?? f.name} <span className="text-silver">({f.kind})</span>
                    {f.last_error && <span className="block text-alert">{f.last_error}</span>}
                    {f.status === "seen" && <span className="block text-silver">waiting until the upload has finished ({f.stable_polls} stable check{f.stable_polls === 1 ? "" : "s"})</span>}
                  </td>
                  <td className="pr-3"><Badge tone={statusTone(f.status)}>{f.status}</Badge>{f.attempts > 0 && <span className="text-silver"> {f.attempts} attempt(s)</span>}</td>
                  <td className="pr-3">{bytes(f.size_bytes)}</td>
                  <td className="pr-3">{when(f.last_seen_at)}</td>
                  <td className="text-right">
                    {["failed", "ignored"].includes(f.status) && (
                      <form action={retryCollectorFile}><input type="hidden" name="file_id" value={f.drive_file_id} /><button className="underline">Retry</button></form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section title="Import history">
        {imports.length === 0 ? <p className="text-silver">No imports yet.</p> : (
          <table className="w-full text-caption">
            <thead className="text-left text-silver"><tr><th className="py-1 pr-3 font-normal">Export</th><th className="pr-3 font-normal">Status</th><th className="pr-3 font-normal">New</th><th className="pr-3 font-normal">Covers</th><th className="pr-3 font-normal">Started</th></tr></thead>
            <tbody>
              {imports.map((i) => (
                <tr key={i.id} className="border-t border-rebate align-top">
                  <td className="py-2 pr-3"><Link href={`/admin/imports/${i.id}`} className="underline">{i.source_name}</Link> <span className="text-silver">({i.source})</span>
                    {i.error && <span className="block text-alert">{i.error}</span>}</td>
                  <td className="pr-3"><Badge tone={statusTone(i.status)}>{i.status.replace("_", " ")}</Badge></td>
                  <td className="pr-3">{i.counts?.new ?? "–"}</td>
                  <td className="pr-3">{i.full_history ? "full history" : i.coverage_from ? `${i.coverage_from.toString().slice(0, 10)} to ${i.coverage_to?.toString().slice(0, 10)}` : "–"}</td>
                  <td className="pr-3">{when(i.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
    </div>
  );
}
