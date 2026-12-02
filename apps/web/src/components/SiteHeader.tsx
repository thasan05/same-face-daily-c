import Link from "next/link";
import type { ReactNode } from "react";

import { CONTACT, instagramUrl } from "@/lib/contact";

import { CameraIcon, LinkIcon, MailIcon } from "./icons";
import { MobileMenu } from "./MobileMenu";
import { TodayCount } from "./TodayCount";

const START_DATE = "2026-01-01";

const NAV = [
  { href: "/archive", label: "Archive" },
  { href: "/evolution", label: "Evolution" },
  { href: "/wall", label: "Wall" },
  { href: "/about", label: "About" },
  { href: "#contact", label: "Contact" },
];

const MORE = [
  { href: "/timeline", label: "Timeline" },
  { href: "/compare", label: "Compare" },
  { href: "/years", label: "Years" },
  { href: "/about#how", label: "How the archive works" },
];

export function SiteHeader({
  overlay = false,
  username = "samefacedaily",
}: {
  overlay?: boolean;
  username?: string;
}) {
  return (
    <header
      className={`${overlay ? "absolute inset-x-0 top-0 z-30" : "relative"} flex items-center justify-between gap-x-4 px-5 pb-4 pt-[max(1rem,env(safe-area-inset-top))] sm:px-8 md:gap-x-6 md:py-5`}
    >
      <Link
        href="/"
        className="wordmark group flex min-h-11 items-center gap-3 text-[1.25rem] no-underline sm:text-[1.35rem]"
      >
        <span
          aria-hidden
          className="relative block size-5 rounded-full border-2 border-paper transition-colors group-hover:border-edge"
        >
          <span className="absolute left-1/2 top-[-5px] h-[6px] w-[2px] -translate-x-1/2 bg-edge" />
        </span>
        SAME.FACE.DAILY
      </Link>
      <nav aria-label="Main" className="ml-auto hidden md:block">
        <ul className="flex flex-wrap gap-x-1 text-caption text-silver">
          {NAV.map((n) => (
            <li key={n.href}>
              <Link href={n.href} className="inline-block rounded-full px-2.5 py-2 no-underline transition-colors hover:text-edge">
                {n.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex items-center gap-2">
        <a
          href={instagramUrl(username)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Instagram, @${username}`}
          className="flex h-11 items-center justify-center gap-2 rounded-full border border-rebate px-3.5 text-caption text-paper no-underline transition-colors hover:border-edge hover:text-edge max-md:w-11 max-md:px-0"
        >
          <CameraIcon className="size-[1.1rem]" />
          <span className="max-md:sr-only">@{username}</span>
        </a>
        <MobileMenu
          items={NAV.filter((n) => n.href !== "#contact")}
          more={[...MORE.filter((n) => n.href !== "/about#how"), { href: "#contact", label: "Contact" }]}
          username={username}
          email={CONTACT.email || undefined}
        />
      </div>
    </header>
  );
}

type Contact = {
  href: string;
  label: string;
  icon: ReactNode;
  external?: boolean;
};

export function SiteFooter({
  username = "samefacedaily",
  currentDay,
}: {
  username?: string;
  currentDay?: number;
}) {
  const contacts: Contact[] = [];
  if (CONTACT.email)
    contacts.push({
      href: `mailto:${CONTACT.email}`,
      label: CONTACT.email,
      icon: <MailIcon />,
    });
  contacts.push({
    href: instagramUrl(username),
    label: `Instagram @${username}`,
    icon: <CameraIcon />,
    external: true,
  });
  if (CONTACT.website) {
    contacts.push({
      href: CONTACT.website,
      label: CONTACT.website.replace(/^https?:\/\//, "").replace(/\/$/, ""),
      icon: <LinkIcon />,
      external: true,
    });
  }
  for (const l of CONTACT.links)
    contacts.push({
      href: l.href,
      label: l.label,
      icon: <LinkIcon />,
      external: true,
    });

  return (
    <footer className="mt-24 border-t border-rebate sm:mt-32">
      <div className="mx-auto grid max-w-[110rem] gap-x-10 gap-y-10 px-5 py-12 sm:px-8 md:grid-cols-[minmax(0,1fr)_auto]">
        <p className="text-[1.9rem] leading-none sm:text-[2.4rem]">
          Day{" "}
          <span className="numeral font-light">
            <TodayCount startDate={START_DATE} fallback={currentDay ?? 0} />
          </span>
          . <span className="italic text-silver">See you tomorrow.</span>
        </p>
        <section
          id="contact"
          aria-labelledby="contact-title"
          className="scroll-mt-8"
        >
          <h2 id="contact-title" className="text-caption text-dim">
            Contact
          </h2>
          <ul className="mt-2">
            {contacts.map((c) => (
              <li key={c.href}>
                <a
                  href={c.href}
                  {...(c.external
                    ? { target: "_blank", rel: "noopener noreferrer" }
                    : {})}
                  className="flex min-h-11 items-center gap-2.5 break-all text-paper no-underline transition-colors hover:text-edge"
                >
                  <span className="text-silver">{c.icon}</span>
                  {c.label}
                </a>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <div className="mx-auto flex max-w-[110rem] flex-wrap items-baseline justify-between gap-x-10 gap-y-3 border-t border-rebate/60 px-5 py-6 text-caption sm:px-8">
        <p className="text-dim">
          &copy; 2026 Tanvir Hasan. All rights reserved. The photographs on this
          site may not be copied, republished or used to train AI models without
          permission.
        </p>
        <ul className="flex flex-wrap gap-x-6 text-silver">
          {MORE.map((n) => (
            <li key={n.href}>
              <Link href={n.href} className="inline-block py-2.5 no-underline hover:text-paper">
                {n.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </footer>
  );
}
