import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { button } from "@/components/admin/ui";
import { requireAdmin } from "@/lib/admin/session";

import { logout } from "../actions";

export const metadata: Metadata = { title: "Admin", robots: { index: false, follow: false } };
export const instant = false;

const NAV = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/review", label: "Review" },
  { href: "/admin/photos", label: "Photographs" },
  { href: "/admin/imports", label: "Imports" },
  { href: "/admin/processing", label: "Processing" },
  { href: "/admin/settings", label: "Settings" },
];

async function SignedIn() {
  const admin = await requireAdmin();
  return (
    <form action={logout} className="flex items-baseline gap-3 text-caption text-silver">
      <span>{admin.email}</span>
      <button className={button}>Sign out</button>
    </form>
  );
}

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <div className="min-h-screen">
      <header className="flex flex-wrap items-baseline justify-between gap-4 border-b border-rebate px-5 py-3 sm:px-8">
        <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2">
          <Link href="/" className="numeral text-xl font-semibold no-underline">SAME.FACE.EVERYDAY</Link>
          <nav aria-label="Admin">
            <ul className="flex flex-wrap gap-x-5 text-caption text-silver">
              {NAV.map((n) => (
                <li key={n.href}><Link href={n.href} className="no-underline hover:text-paper hover:underline">{n.label}</Link></li>
              ))}
            </ul>
          </nav>
        </div>
        <Suspense fallback={null}><SignedIn /></Suspense>
      </header>
      <main className="px-5 py-8 sm:px-8">
        <Suspense fallback={<p className="text-silver">Loading…</p>}>{children}</Suspense>
      </main>
    </div>
  );
}
