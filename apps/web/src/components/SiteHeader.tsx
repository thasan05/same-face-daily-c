import Link from "next/link";

const NAV = [
  { href: "/archive", label: "Archive" },
  { href: "/timeline", label: "Timeline" },
  { href: "/compare", label: "Compare" },
  { href: "/evolution", label: "Face evolution" },
  { href: "/wall", label: "Wall" },
  { href: "/years", label: "Years" },
  { href: "/about", label: "About" },
];

export function SiteHeader({ overlay = false }: { overlay?: boolean }) {
  return (
    <header
      className={`${overlay ? "absolute inset-x-0 top-0 z-30" : "relative border-b border-rebate"} flex flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-5 sm:px-8`}
    >
      <Link href="/" className="wordmark group flex items-center gap-3 text-[1.55rem] no-underline">
        <span aria-hidden className="relative block size-6 rounded-full border-2 border-paper transition-colors group-hover:border-edge">
          <span className="absolute left-1/2 top-[-5px] h-[7px] w-[2px] -translate-x-1/2 bg-edge" />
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
    <footer className="mt-40 border-t border-rebate">
      <div className="mx-auto max-w-[110rem] px-5 pb-12 pt-20 sm:px-8">
        <p className="text-[3rem] leading-[1] sm:text-[5.5rem] lg:text-[7.5rem]">
          {currentDay ? (
            <>
              Day <span className="numeral font-light">{currentDay}</span>.{" "}
              <span className="italic text-silver">See you tomorrow.</span>
            </>
          ) : (
            <span className="italic">One face, every day.</span>
          )}
        </p>
        <div className="mt-16 flex flex-wrap justify-between gap-6 text-caption text-silver">
          <p className="measure">
            Every photograph here is an unaltered original posted to{" "}
            <a href={`https://www.instagram.com/${username}/`} className="text-paper underline decoration-rebate underline-offset-4 hover:text-edge">
              @{username}
            </a>
            . Averages and composites are computed from those photographs and are always labelled as such.
          </p>
          <p>
            <Link href="/about" className="underline decoration-rebate underline-offset-4 hover:text-paper">
              How the archive works
            </Link>
          </p>
        </div>
      </div>
    </footer>
  );
}
