import Link from "next/link";

const NAV = [
  { href: "/archive", label: "Archive" },
  { href: "/evolution", label: "Evolution" },
  { href: "/wall", label: "Wall" },
  { href: "/about", label: "About" },
];

const MORE = [
  { href: "/timeline", label: "Timeline" },
  { href: "/compare", label: "Compare" },
  { href: "/years", label: "Years" },
  { href: "/about#how", label: "How the archive works" },
];

export function SiteHeader({ overlay = false }: { overlay?: boolean }) {
  return (
    <header
      className={`${overlay ? "absolute inset-x-0 top-0 z-30" : "relative"} flex flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-5 sm:px-8`}
    >
      <Link href="/" className="wordmark group flex items-center gap-3 text-[1.35rem] no-underline">
        <span aria-hidden className="relative block size-5 rounded-full border-2 border-paper transition-colors group-hover:border-edge">
          <span className="absolute left-1/2 top-[-5px] h-[6px] w-[2px] -translate-x-1/2 bg-edge" />
        </span>
        SAME.FACE.DAILY
      </Link>
      <nav aria-label="Main">
        <ul className="flex flex-wrap gap-x-6 gap-y-1 text-caption text-silver">
          {NAV.map((n) => (
            <li key={n.href}>
              <Link href={n.href} className="no-underline transition-colors hover:text-edge">
                {n.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}

export function SiteFooter({ username = "samefacedaily", currentDay }: { username?: string; currentDay?: number }) {
  return (
    <footer className="mt-32 border-t border-rebate">
      <div className="mx-auto flex max-w-[110rem] flex-wrap items-baseline justify-between gap-x-10 gap-y-6 px-5 py-12 sm:px-8">
        <p className="text-[1.9rem] leading-none sm:text-[2.4rem]">
          {currentDay ? (
            <>
              Day <span className="numeral font-light">{currentDay}</span>.{" "}
              <span className="italic text-silver">See you tomorrow.</span>
            </>
          ) : (
            <span className="italic">One face, every day.</span>
          )}
        </p>
        <ul className="flex flex-wrap gap-x-6 gap-y-2 text-caption text-silver">
          {MORE.map((n) => (
            <li key={n.href}>
              <Link href={n.href} className="no-underline hover:text-paper">{n.label}</Link>
            </li>
          ))}
          <li>
            <a href={`https://www.instagram.com/${username}/`} className="text-paper no-underline hover:text-edge">
              @{username}
            </a>
          </li>
        </ul>
      </div>
      <p className="mx-auto max-w-[110rem] px-5 pb-10 text-caption text-dim sm:px-8">
        &copy; 2026 Tanvir Hasan. All rights reserved. The photographs on this site may not be copied, republished or used
        to train AI models without permission.
      </p>
    </footer>
  );
}
