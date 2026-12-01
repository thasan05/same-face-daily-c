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
      className={`${overlay ? "relative border-b border-rebate lg:absolute lg:inset-x-0 lg:top-0 lg:z-30 lg:border-0" : "relative border-b border-rebate"} flex flex-wrap items-baseline justify-between gap-x-8 gap-y-2 px-5 py-4 sm:px-8`}
    >
      <Link href="/" className="numeral text-[1.65rem] font-semibold tracking-[0.02em] no-underline">
        SAME.FACE.EVERYDAY
      </Link>
      <nav aria-label="Main">
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-caption text-silver">
          {NAV.map((n) => (
            <li key={n.href}>
              <Link href={n.href} className="no-underline hover:text-paper hover:underline">
                {n.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}

export function SiteFooter({ username = "samefacedaily" }: { username?: string }) {
  return (
    <footer className="mt-24 border-t border-rebate px-5 py-10 text-caption text-silver sm:px-8">
      <div className="flex flex-wrap justify-between gap-6">
        <p className="measure">
          Every photograph here is an unaltered original posted to{" "}
          <a href={`https://www.instagram.com/${username}/`} className="underline hover:text-paper">
            @{username}
          </a>
          . Averages and composites are computed from those photographs and are always labelled as such.
        </p>
        <p>
          <Link href="/about" className="underline hover:text-paper">
            How the archive works
          </Link>
        </p>
      </div>
    </footer>
  );
}
