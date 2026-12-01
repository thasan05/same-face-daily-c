import type { Metadata } from "next";

import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false } };

export default function LoginPage() {
  return (
    <main className="flex min-h-screen items-center justify-center px-5">
      <div className="w-full max-w-sm">
        <p className="numeral text-2xl font-semibold">SAME.FACE.EVERYDAY</p>
        <h1 className="mt-6 text-title">Archive admin</h1>
        <LoginForm />
      </div>
    </main>
  );
}
