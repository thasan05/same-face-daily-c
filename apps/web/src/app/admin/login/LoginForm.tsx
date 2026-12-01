"use client";

import { useActionState } from "react";

import { input, primary } from "@/components/admin/ui";

import { login } from "../actions";

export function LoginForm() {
  const [state, action, pending] = useActionState(login, null);
  return (
    <form action={action} className="mt-8 space-y-6">
      <label className="block text-caption text-silver">
        Email
        <input key={state?.email ?? ""} name="email" type="email" autoComplete="username" required defaultValue={state?.email ?? ""} className={input} />
      </label>
      <label className="block text-caption text-silver">
        Password
        <input name="password" type="password" autoComplete="current-password" required className={input} />
      </label>
      {state?.error && <p role="alert" className="text-caption text-alert">{state.error}</p>}
      <button type="submit" disabled={pending} className={primary}>{pending ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}
