"use client";

import { useActionState } from "react";

import { saveSettings } from "@/app/admin/actions";

import { Section, input, primary } from "./ui";

export function SettingsForm({ settings: s, folders }: { settings: Record<string, unknown>; folders: { id: string; name: string }[] }) {
  const [state, action, pending] = useActionState(saveSettings, null);
  const n = (s.notifications ?? {}) as { email?: string | null; telegram_chat_id?: string | null; on?: string[] };
  const on = new Set(n.on ?? ["import", "review", "failure"]);
  return (
    <form action={action}>
      <Section title="Collection">
        <div className="space-y-5">
          <label className="block text-caption text-silver">
            Google Drive folder (link or ID)
            <input name="drive_folder_id" defaultValue={(s.drive_folder_id as string) ?? ""} list="drive-folders" className={input}
              placeholder="https://drive.google.com/drive/folders/…" />
            <datalist id="drive-folders">{folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</datalist>
          </label>
          <label className="block w-48 text-caption text-silver">
            Check every (hours)
            <input name="poll_interval_hours" type="number" min={1} max={168} defaultValue={Number(s.poll_interval_hours ?? 6)} className={input} />
          </label>
          <label className="flex items-baseline gap-2 text-body">
            <input type="checkbox" name="auto_publish_verified" defaultChecked={s.auto_publish_verified !== false} className="accent-[var(--color-edge)]" />
            Publish new photographs automatically when their day number and date check out
          </label>
          <label className="block w-48 text-caption text-silver">
            Similar-photo sensitivity (0 = identical only)
            <input name="similar_hash_threshold" type="number" min={0} max={16} defaultValue={Number(s.similar_hash_threshold ?? 0)} className={input} />
          </label>
        </div>
      </Section>

      <Section title="Notifications">
        <div className="space-y-5">
          <label className="block text-caption text-silver">E-mail address<input name="notify_email" type="email" defaultValue={n.email ?? ""} className={input} /></label>
          <label className="block text-caption text-silver">Telegram chat ID (optional)<input name="telegram_chat_id" defaultValue={n.telegram_chat_id ?? ""} className={input} /></label>
          <fieldset className="flex flex-wrap gap-x-6 gap-y-2 text-body">
            <legend className="mb-1 text-caption text-silver">Send a message when</legend>
            <label className="flex items-baseline gap-2"><input type="checkbox" name="on_import" defaultChecked={on.has("import")} className="accent-[var(--color-edge)]" />an export is imported</label>
            <label className="flex items-baseline gap-2"><input type="checkbox" name="on_review" defaultChecked={on.has("review")} className="accent-[var(--color-edge)]" />something needs review</label>
            <label className="flex items-baseline gap-2"><input type="checkbox" name="on_failure" defaultChecked={on.has("failure")} className="accent-[var(--color-edge)]" />something fails</label>
          </fieldset>
        </div>
      </Section>

      <Section title="Website">
        <div className="space-y-5">
          <label className="block text-caption text-silver">Site title<input name="site_title" defaultValue={(s.site_title as string) ?? ""} className={input} /></label>
          <label className="block text-caption text-silver">
            About text (paragraphs separated by a blank line)
            <textarea name="about_text" rows={8} defaultValue={(s.about_text as string) ?? ""} className={input} />
          </label>
        </div>
      </Section>

      <Section title="Project calendar">
        <p className="mb-4 text-caption text-edge">Changing these re-checks every photograph. Leave them alone unless they are wrong.</p>
        <div className="grid gap-5 sm:grid-cols-2">
          <label className="block text-caption text-silver">Day 1 is<input name="start_date" defaultValue={(s.start_date as string) ?? "2026-01-01"} className={input} /></label>
          <label className="block text-caption text-silver">Time zone for counting days<input name="timezone" defaultValue={(s.timezone as string) ?? "Asia/Dhaka"} className={input} /></label>
        </div>
      </Section>

      <div className="mt-8 flex items-baseline gap-4">
        <button disabled={pending} className={primary}>{pending ? "Saving…" : "Save settings"}</button>
        {state?.error && <p role="alert" className="text-caption text-alert">{state.error}</p>}
        {state?.ok && <p role="status" className="text-caption text-ok">{state.ok}</p>}
      </div>
    </form>
  );
}
