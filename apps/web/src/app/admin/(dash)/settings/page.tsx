import { SettingsForm } from "@/components/admin/SettingsForm";
import { PageTitle, Section, button, when } from "@/components/admin/ui";
import { one, q } from "@/lib/admin/db";
import { requireAdmin } from "@/lib/admin/session";

import { requestJob } from "../../actions";

// The admin reads the session on every request; opt out of instant-navigation validation.
export const instant = false;

export default async function Settings() {
  await requireAdmin();
  const rows = await q<{ key: string; value: unknown }>("select key, value from archive.project_settings");
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value])) as Record<string, unknown>;
  const lastCheck = await one<{ status: string; result: Record<string, unknown> | null; last_error: string | null; finished_at: string | null }>(
    "select status, result, last_error, finished_at from archive.processing_jobs where kind = 'drive_check' order by id desc limit 1");
  const folders = await one<{ result: { folders?: { id: string; name: string }[] } | null; finished_at: string | null }>(
    "select result, finished_at from archive.processing_jobs where kind = 'drive_list_folders' and status = 'succeeded' order by id desc limit 1");
  const notify = await one<{ status: string; result: Record<string, string> | null; finished_at: string | null }>(
    "select status, result, finished_at from archive.processing_jobs where kind = 'notify_test' order by id desc limit 1");
  const found = (lastCheck?.result?.exports_found as { name: string; path: string }[] | undefined) ?? [];

  return (
    <div>
      <PageTitle>Settings</PageTitle>
      <div className="grid gap-x-12 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <SettingsForm settings={s} folders={folders?.result?.folders ?? []} />
        <div>
          <Section title="Google Drive connection">
            <p className="text-caption text-silver">
              The worker reads the folder with its own Google identity (a service account). Share the export folder with that
              account&apos;s e-mail address as a Viewer, paste the folder link on the left, save, then test.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <form action={requestJob}><input type="hidden" name="kind" value="drive_check" /><input type="hidden" name="back" value="/admin/settings" /><button className={button}>Test connection</button></form>
              <form action={requestJob}><input type="hidden" name="kind" value="drive_list_folders" /><input type="hidden" name="back" value="/admin/settings" /><button className={button}>List folders I can see</button></form>
            </div>
            {lastCheck && (
              <div className="mt-4 text-caption">
                <p>Last test: {lastCheck.status} {when(lastCheck.finished_at)}</p>
                {lastCheck.last_error && <p className="text-alert">{lastCheck.last_error.split("\n")[0]}</p>}
                {lastCheck.result?.ok === true && (
                  <p className="text-ok">Connected to “{(lastCheck.result.folder as { name: string }).name}”. {found.length} export(s) visible{found.length ? `: ${found.map((f) => f.path).join(", ")}` : ""}.</p>
                )}
                {lastCheck.result?.ok === false && <p className="text-alert">{String(lastCheck.result.error)}</p>}
                {lastCheck.status === "queued" && <p className="text-silver">Waiting for the worker; refresh in a few seconds.</p>}
              </div>
            )}
          </Section>
          <Section title="Notifications">
            <form action={requestJob}><input type="hidden" name="kind" value="notify_test" /><input type="hidden" name="back" value="/admin/settings" /><button className={button}>Send a test message</button></form>
            {notify && <p className="mt-2 text-caption text-silver">Last test {when(notify.finished_at)}: {notify.result ? Object.entries(notify.result).map(([k, v]) => `${k} ${v}`).join(", ") : notify.status}</p>}
          </Section>
        </div>
      </div>
    </div>
  );
}
