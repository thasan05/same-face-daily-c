"use client";

import { useActionState } from "react";

import { correctPhoto } from "@/app/admin/actions";

import { button, input } from "./ui";

export function CorrectionForm({ photoId, field, label, defaultValue, wide }: {
  photoId: string; field: string; label: string; defaultValue: string; wide?: boolean;
}) {
  const [state, action, pending] = useActionState(correctPhoto, null);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="photo_id" value={photoId} />
      <input type="hidden" name="field" value={field} />
      <label className="block text-caption text-silver">
        {label}
        {wide ? <textarea name="value" defaultValue={defaultValue} rows={2} className={input} />
          : <input name="value" defaultValue={defaultValue} className={input} />}
      </label>
      <label className="block text-caption text-silver">
        Reason
        <input name="reason" required className={input} placeholder="Kept in the history" />
      </label>
      <button disabled={pending} className={button}>{pending ? "Saving…" : `Save ${label.toLowerCase().split(" (")[0]}`}</button>
      {state?.error && <p role="alert" className="text-caption text-alert">{state.error}</p>}
      {state?.ok && <p role="status" className="text-caption text-ok">{state.ok}</p>}
    </form>
  );
}
