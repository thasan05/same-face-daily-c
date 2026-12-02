"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { CameraIcon, MailIcon } from "./icons";

type Item = { href: string; label: string };

/** Phones: a Menu button that opens the whole site as a full-screen list of large links. */
export function MobileMenu({ items, more, username, email }: { items: Item[]; more: Item[]; username: string; email?: string }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const close = () => setOpen(false);
  const current = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href.split("#")[0]) && !href.includes("#"));

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        aria-controls="mobile-menu"
        className="flex h-11 items-center gap-2.5 rounded-full border border-rebate pl-4 pr-3.5 text-caption text-paper md:hidden"
      >
        Menu
        <svg viewBox="0 0 16 10" aria-hidden className="h-2.5 w-4" fill="currentColor">
          <rect width="16" height="1.6" rx=".8" />
          <rect y="8.4" width="11" height="1.6" rx=".8" />
        </svg>
      </button>

      {open && (
        <div
          id="mobile-menu"
          role="dialog"
          aria-modal="true"
          aria-label="Menu"
          className="menu-in fixed inset-0 z-50 flex flex-col overflow-y-auto bg-ground px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1.25rem,env(safe-area-inset-top))] md:hidden"
        >
          <div className="flex items-center justify-between">
            <Link href="/" onClick={close} className="wordmark text-[1.35rem] no-underline">SAME.FACE.DAILY</Link>
            <button
              type="button"
              onClick={close}
              className="flex h-11 items-center gap-2 rounded-full border border-rebate px-4 text-caption text-paper"
            >
              Close
              <svg viewBox="0 0 10 10" aria-hidden className="size-2.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M1 1l8 8M9 1L1 9" />
              </svg>
            </button>
          </div>

          <nav aria-label="Main" className="mt-10">
            <ul>
              {[{ href: "/", label: "Home" }, ...items].map((n) => (
                <li key={n.href} className="border-b border-rebate/70">
                  <Link
                    href={n.href}
                    onClick={close}
                    aria-current={current(n.href) ? "page" : undefined}
                    className="flex items-center justify-between py-3.5 text-[2.1rem] leading-tight text-paper no-underline aria-[current=page]:text-edge"
                  >
                    {n.label}
                  </Link>
                </li>
              ))}
            </ul>
            <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-1">
              {more.map((n) => (
                <li key={n.href}>
                  <Link href={n.href} onClick={close} className="inline-block py-2.5 text-silver no-underline">
                    {n.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <div className="mt-auto space-y-1 pt-10">
            {email && (
              <a href={`mailto:${email}`} className="flex items-center gap-3 py-2.5 text-paper no-underline">
                <MailIcon className="size-5 text-silver" /> {email}
              </a>
            )}
            <a href={`https://www.instagram.com/${username}/`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 py-2.5 text-paper no-underline">
              <CameraIcon className="size-5 text-silver" /> Instagram @{username}
            </a>
          </div>
        </div>
      )}
    </>
  );
}
