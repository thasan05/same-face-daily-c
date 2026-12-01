import Link from "next/link";

import { Badge, PageTitle, Section, button, statusTone, when } from "@/components/admin/ui";
import { q } from "@/lib/admin/db";
import { requireAdmin } from "@/lib/admin/session";

import { requestJob, retryJob } from "../../actions";

// The admin reads the session on every request; opt out of instant-navigation validation.
export const instant = false;

const ACTIONS = [
  { kind: "regenerate_all_variants", label: "Regenerate website images", note: "Rebuilds every display size from the originals." },
  { kind: "refresh_composites", label: "Update composites", note: "Rolling averages, monthly and annual composites, contact sheets.", payload: { ignore_pending: "true" } },
  { kind: "render_films", label: "Render films", note: "The complete timelapse and one film per year." },
  { kind: "reanalyze", label: "Re-check chronology", note: "Re-runs the day-number checks across the archive." },
  { kind: "publish_site", label: "Republish the website", note: "Publishes approved photographs and refreshes the site." },
];

export default async function Processing() {
  await requireAdmin();
  const [jobs, counts, artifacts] = await Promise.all([
    q<{ id: number; kind: string; status: string; attempts: number; max_attempts: number; last_error: string | null;
      created_at: string; finished_at: string | null; created_by: string; result: Record<string, unknown> | null }>(
      "select * from archive.processing_jobs order by id desc limit 80"),
    q<{ kind: string; status: string; n: string }>("select kind, status, count(*) as n from archive.processing_jobs where status in ('queued','running','dead') group by 1, 2 order by 1"),
    q<{ kind: string; n: string; latest: string }>("select kind, count(*) as n, max(created_at) as latest from archive.artifacts where status = 'ready' group by 1 order by 1"),
  ]);
  return (
    <div>
      <PageTitle aside={<Link href="/admin/processing" className="text-caption underline">Refresh</Link>}>Processing</PageTitle>
      <Section title="Run">
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {ACTIONS.map((a) => (
            <li key={a.kind} className="border border-rebate p-4">
              <form action={requestJob}>
                <input type="hidden" name="kind" value={a.kind} />
                {Object.entries(a.payload ?? {}).map(([k, v]) => <input key={k} type="hidden" name={`p_${k}`} value={v} />)}
                <button className={button}>{a.label}</button>
              </form>
              <p className="mt-2 text-caption text-silver">{a.note}</p>
            </li>
          ))}
        </ul>
      </Section>

      <div className="grid gap-x-12 lg:grid-cols-2">
        <Section title="Queue">
          {counts.length === 0 ? <p className="text-silver">Nothing waiting.</p> : (
            <ul className="text-caption">{counts.map((c) => <li key={c.kind + c.status}>{c.kind}: <Badge tone={statusTone(c.status)}>{c.status}</Badge> {c.n}</li>)}</ul>
          )}
        </Section>
        <Section title="Generated files">
          <ul className="text-caption">{artifacts.map((a) => <li key={a.kind}>{a.kind.replace("_", " ")}: {a.n} <span className="text-silver">(latest {when(a.latest)})</span></li>)}</ul>
        </Section>
      </div>

      <Section title="Recent jobs">
        <table className="w-full text-caption">
          <tbody>
            {jobs.map((j) => (
              <tr key={j.id} className="border-t border-rebate align-top">
                <td className="py-1.5 pr-3 text-silver">#{j.id}</td>
                <td className="pr-3">{j.kind}</td>
                <td className="pr-3"><Badge tone={statusTone(j.status)}>{j.status}</Badge>{j.attempts > 1 && <span className="text-silver"> try {j.attempts}/{j.max_attempts}</span>}</td>
                <td className="pr-3 text-silver">{when(j.finished_at ?? j.created_at)}</td>
                <td className="max-w-md pr-3">
                  {j.last_error && <details><summary className="cursor-pointer text-alert">{j.last_error.split("\n")[0]}</summary><pre className="whitespace-pre-wrap text-dim">{j.last_error}</pre></details>}
                  {j.status === "succeeded" && j.result && <span className="text-dim">{JSON.stringify(j.result).slice(0, 140)}</span>}
                </td>
                <td className="text-right">
                  {["failed", "dead"].includes(j.status) && <form action={retryJob}><input type="hidden" name="job_id" value={j.id} /><button className="underline">Retry</button></form>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>
    </div>
  );
}
