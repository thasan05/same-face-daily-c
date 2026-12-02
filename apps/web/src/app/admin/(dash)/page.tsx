import Link from "next/link";

import { Badge, PageTitle, Section, Stat, bytes, statusTone, when } from "@/components/admin/ui";
import { one, q } from "@/lib/admin/db";
import { requireAdmin } from "@/lib/admin/session";

// The admin reads the session on every request; opt out of instant-navigation validation.
export const instant = false;

export default async function Overview() {
  await requireAdmin();
  const [stats, counts, open, imports, settings, heartbeat, backup, jobs] = await Promise.all([
    one<{ current_day_number: number; total_photographs: string; latest_day_number: number | null; timezone: string }>(
      "select * from public_api.stats"),
    one<{ verified: string; review: string; pending: string; hidden: string; total: string }>(
      `select count(*) filter (where verification in ('verified','owner_verified') and visibility = 'public') as verified,
              count(*) filter (where verification = 'needs_review') as review,
              count(*) filter (where visibility = 'pending') as pending,
              count(*) filter (where visibility = 'hidden') as hidden, count(*) as total from archive.photos`),
    q<{ kind: string; n: string; days: number[] }>(
      `select kind, count(*) as n, array_agg(day_number order by day_number) filter (where day_number is not null) as days
       from archive.chronology_warnings where status = 'open' group by kind order by kind`),
    q<{ id: string; status: string; source_name: string; created_at: string; counts: Record<string, number> }>(
      "select id, status, source_name, created_at, counts from archive.imports order by created_at desc limit 6"),
    q<{ key: string; value: unknown }>("select key, value from archive.project_settings"),
    one<{ worker: string; last_seen: string; version: string; recent: boolean }>(
      // A scheduled worker reports how often it runs (info.max_minutes); an always-on worker every few minutes.
      "select *, last_seen > now() - make_interval(mins => coalesce((info->>'max_minutes')::int, 10)) as recent from archive.worker_heartbeats order by last_seen desc limit 1"),
    one<{ finished_at: string; bytes: number; status: string; restore_tested_at: string | null }>(
      "select * from archive.backups order by started_at desc limit 1"),
    q<{ status: string; n: string }>("select status, count(*) as n from archive.processing_jobs group by status"),
  ]);
  const s = Object.fromEntries(settings.map((r) => [r.key, r.value])) as Record<string, unknown>;
  const tz = stats?.timezone ?? "Asia/Dhaka";
  const missing = open.find((o) => o.kind === "missing_day");
  const conflicts = open.filter((o) => ["duplicate_day", "date_mismatch", "duplicate_date", "unparsed_caption", "identity_conflict"].includes(o.kind))
    .reduce((n, o) => n + Number(o.n), 0);
  const usage = s.storage_usage as { private?: { objects: number; bytes: number }; public?: { objects: number; bytes: number }; at?: string } | undefined;
  const jobCount = Object.fromEntries(jobs.map((j) => [j.status, Number(j.n)]));
  const lastCollect = s.last_collect_result as { error?: string; checked_at?: string } | null;
  const workerOk = heartbeat?.recent;

  return (
    <div>
      <PageTitle aside={<span className="text-caption text-silver">Today is day {stats?.current_day_number}</span>}>Overview</PageTitle>
      <div className="mt-8 grid grid-cols-2 gap-8 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Public, verified photographs" value={counts?.verified ?? 0} />
        <Stat label="Latest day number" value={stats?.latest_day_number ?? "–"} />
        <Stat label="Need review" value={counts?.review ?? 0} href="/admin/review" tone={Number(counts?.review) ? "warn" : undefined} />
        <Stat label="Chronology conflicts" value={conflicts} href="/admin/review" tone={conflicts ? "warn" : undefined} />
        <Stat label="Missing days" value={missing ? missing.n : 0} href="/admin/review#missing_day" />
        <Stat label="Failed jobs" value={jobCount.dead ?? 0} href="/admin/processing" tone={jobCount.dead ? "bad" : undefined} />
      </div>
      {missing && missing.days.length <= 40 && (
        <p className="mt-4 text-caption text-silver">Missing day numbers: {missing.days.join(", ")}</p>
      )}

      <div className="grid gap-x-12 lg:grid-cols-2">
        <Section title="Recent imports" aside={<Link href="/admin/imports" className="text-caption underline">All imports</Link>}>
          {imports.length === 0 ? <p className="text-silver">No exports imported yet.</p> : (
            <table className="w-full text-caption">
              <tbody>
                {imports.map((i) => (
                  <tr key={i.id} className="border-b border-rebate">
                    <td className="py-2 pr-3"><Link href={`/admin/imports/${i.id}`} className="underline">{i.source_name}</Link></td>
                    <td className="py-2 pr-3"><Badge tone={statusTone(i.status)}>{i.status.replace("_", " ")}</Badge></td>
                    <td className="py-2 pr-3 text-silver">{i.counts?.new ?? 0} new</td>
                    <td className="py-2 text-right text-silver">{when(i.created_at, tz)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        <Section title="System">
          <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-caption">
            <dt className="text-silver">Worker</dt>
            <dd>{heartbeat ? <><Badge tone={workerOk ? "ok" : "bad"}>{workerOk ? "running" : "not responding"}</Badge> last seen {when(heartbeat.last_seen, tz)}</> : <Badge tone="bad">never seen</Badge>}</dd>
            <dt className="text-silver">Google Drive</dt>
            <dd>
              {s.drive_folder_id ? <>checked {when(s.last_collect_at as string, tz)}{lastCollect?.error && <span className="block text-alert">{lastCollect.error}</span>}</>
                : <Link href="/admin/settings" className="text-edge underline">Not connected: choose a folder</Link>}
            </dd>
            <dt className="text-silver">Queue</dt>
            <dd>{jobCount.queued ?? 0} waiting, {jobCount.running ?? 0} running</dd>
            <dt className="text-silver">Last backup</dt>
            <dd>{backup ? <><Badge tone={statusTone(backup.status)}>{backup.status}</Badge> {when(backup.finished_at, tz)}, {bytes(backup.bytes)}{backup.restore_tested_at && <span className="block text-silver">restore last tested {when(backup.restore_tested_at, tz)}</span>}</> : <Badge tone="bad">no backup yet</Badge>}</dd>
            <dt className="text-silver">Storage</dt>
            <dd>{usage?.private ? <>{bytes(usage.private.bytes)} private ({usage.private.objects} files), {bytes(usage.public?.bytes)} public <span className="text-silver">as of {when(usage.at, tz)}</span></> : "measured daily by the worker"}</dd>
            <dt className="text-silver">Photographs</dt>
            <dd>{counts?.total ?? 0} archived: {counts?.pending ?? 0} awaiting review, {counts?.hidden ?? 0} hidden</dd>
          </dl>
        </Section>
      </div>
    </div>
  );
}
