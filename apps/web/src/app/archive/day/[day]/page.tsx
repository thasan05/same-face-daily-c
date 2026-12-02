import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { Print } from "@/components/dial/Print";
import { imprintText, Segments } from "@/components/dial/Segments";
import { YearStrip } from "@/components/dial/YearStrip";
import { KeyNav } from "@/components/KeyNav";
import { SiteFooter, SiteHeader } from "@/components/SiteHeader";
import { getAllPhotos, getDay, getIndex } from "@/lib/archive";
import { formatDate, mediaUrl, pick } from "@/lib/media";

export async function generateStaticParams() {
  const photos = await getAllPhotos();
  const days = [...new Set(photos.map((p) => p.day_number))];
  // Cache Components needs at least one entry; day 1 always exists as a page.
  return [...new Set(["1", ...days.slice(-60).map(String)])].map((day) => ({ day }));
}

export async function generateMetadata(props: PageProps<"/archive/day/[day]">): Promise<Metadata> {
  const { day } = await props.params;
  const n = Number(day);
  const { photos } = await getDay(n);
  const p = photos[0];
  if (!p) return { title: `Day ${day}` };
  const og = pick(p.assets, 1080);
  return {
    title: `Day ${n}`,
    description: `Day ${n} of SAME.FACE.DAILY, ${formatDate(p.capture_date)}.`,
    openGraph: og ? { images: [{ url: mediaUrl(og.k), width: og.w, height: og.h }] } : undefined,
  };
}

function expectedDate(start: string, n: number): string {
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n - 1);
  return d.toISOString().slice(0, 10);
}

function dhakaTime(iso: string, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz, day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(iso));
}

async function Day({ params }: { params: Promise<{ day: string }> }) {
  const { day } = await params;
  if (!/^\d{1,5}$/.test(day)) notFound();
  const n = Number(day);
  const [{ photos, prev, next }, index, all] = await Promise.all([getDay(n), getIndex(), getAllPhotos()]);
  const ringDays = all.filter((p) => p.day_sequence === 1).map((p) => ({ d: p.day_number, date: p.capture_date, c: p.colours?.shirt }));
  const { stats } = index;
  if (n < 1 || n > Math.max(stats.current_day_number, stats.latest_day_number ?? 0)) notFound();

  const nav = (
    <nav aria-label="Days" className="space-y-5">
      <div className="grid grid-cols-2 gap-3">
        {prev !== null ? (
          <Link href={`/archive/day/${prev}`} prefetch className="group rounded-2xl border border-rebate px-4 py-3 no-underline transition-colors hover:border-edge">
            <span className="block text-caption text-silver">Previous</span>
            <span className="numeral text-[2.4rem] font-light group-hover:text-edge">Day {prev}</span>
          </Link>
        ) : <span className="rounded-2xl border border-rebate/50 px-4 py-3 text-caption text-dim">First day</span>}
        {next !== null ? (
          <Link href={`/archive/day/${next}`} prefetch className="group rounded-2xl border border-rebate px-4 py-3 text-right no-underline transition-colors hover:border-edge">
            <span className="block text-caption text-silver">Next</span>
            <span className="numeral text-[2.4rem] font-light group-hover:text-edge">Day {next}</span>
          </Link>
        ) : <span className="rounded-2xl border border-rebate/50 px-4 py-3 text-right text-caption text-dim">Latest day</span>}
      </div>
      <p className="flex flex-wrap gap-x-6 text-caption">
        <Link href={`/compare?a=1&b=${n}`} className="inline-block py-2 text-silver underline decoration-rebate underline-offset-4 hover:text-paper">Compare with day 1</Link>
        <Link href={`/archive?y=${expectedDate(stats.start_date, n).slice(0, 4)}&m=${Number(expectedDate(stats.start_date, n).slice(5, 7))}`}
          className="inline-block py-2 text-silver underline decoration-rebate underline-offset-4 hover:text-paper">Back to the month</Link>
      </p>
    </nav>
  );

  if (photos.length === 0) {
    const later = (stats.latest_day_number ?? 0) < n;
    return (
      <article className="px-5 pt-12 sm:px-8">
        <KeyNav prev={prev !== null ? `/archive/day/${prev}` : null} next={next !== null ? `/archive/day/${next}` : null} />
        <h1 className="numeral text-[30vw] font-light text-dim sm:text-[14rem]">{n}</h1>
        <p className="mt-6 text-lede">{formatDate(expectedDate(stats.start_date, n))}</p>
        <p className="measure mt-4 text-silver">
          {later
            ? "This day has not reached the archive yet. New days arrive with each monthly Instagram export."
            : "No photograph is archived for this day. It may be awaiting review, or the day may have no photograph."}
        </p>
        <div className="mt-8">{nav}</div>
      </article>
    );
  }

  const first = photos[0];
  const startYear = Number(stats.start_date.slice(0, 4));
  return (
    <article className="pt-8">
      <KeyNav prev={prev !== null ? `/archive/day/${prev}` : null} next={next !== null ? `/archive/day/${next}` : null} />
      <div className="mx-auto grid max-w-[110rem] gap-10 px-5 sm:px-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)] lg:gap-16">
        <div className="space-y-8" data-swipe>
          {photos.map((p) => (
            <Print
              key={p.id}
              assets={p.assets}
              lqip={p.lqip}
              alt={`Self-portrait, day ${n}${photos.length > 1 ? `, photograph ${p.day_sequence}` : ""}`}
              sizes="(min-width: 1024px) 60vw, 100vw"
              width={p.width}
              height={p.height}
              priority={p.day_sequence === 1}
              date={p.capture_date}
              stampSize="text-[1.3rem] sm:text-[1.9rem]"
              className="mx-auto w-fit overflow-hidden rounded-[1.25rem]"
              imgClassName="h-auto max-h-[88svh] w-auto max-w-full"
            />
          ))}
        </div>
        <div className="lg:sticky lg:top-8 lg:self-start">
          <h1>
            <span className="block text-caption text-silver">Day</span>
            <span className="numeral block text-[clamp(6rem,16vw,11rem)] font-light leading-[0.85]">{n}</span>
          </h1>
          <YearStrip
            days={ringDays}
            markDate={first.capture_date}
            today={Number(first.capture_date.slice(0, 4)) === startYear ? stats.current_day_number - 1 : null}
            className="mt-8"
          />
          <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
            <p className="text-lede">{formatDate(first.capture_date)}</p>
            <Segments text={imprintText(first.capture_date)} className="imprint text-[1.6rem]" />
          </div>
          {photos.map((p) => p.caption && (
            <blockquote key={p.id} className="measure mt-8 text-[1.6rem] italic leading-snug text-paper">
              &ldquo;{p.caption}&rdquo;
            </blockquote>
          ))}
          <dl className="mt-8 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 border-t border-rebate pt-6 text-caption">
            <dt className="text-silver">Posted to Instagram</dt>
            <dd>{first.published_at ? dhakaTime(first.published_at, stats.timezone) : "unknown"}</dd>
            <dt className="text-silver">Photographs</dt>
            <dd>{photos.length}</dd>
            <dt className="text-silver">Original size</dt>
            <dd>{first.width} × {first.height}</dd>
            {first.colours?.shirt && (
              <>
                <dt className="text-silver">Colour of the day</dt>
                <dd className="flex items-center gap-2">
                  <span className="inline-block size-4 rounded-full ring-1 ring-rebate" style={{ background: first.colours.shirt }} />
                  {first.colours.shirt}
                </dd>
              </>
            )}
          </dl>
          <div className="mt-8">{nav}</div>
          <p className="mt-6 text-caption text-dim">
            <span className="pointer-coarse:hidden">Use the ← and → keys to move between days.</span>
            <span className="hidden pointer-coarse:inline">Swipe the photograph to move between days.</span>
          </p>
        </div>
      </div>
    </article>
  );
}

export default async function DayPage(props: PageProps<"/archive/day/[day]">) {
  const index = await getIndex();
  return (
    <main>
      <SiteHeader />
      <Suspense fallback={<div className="px-5 pt-12 text-silver sm:px-8">Loading…</div>}>
        <Day params={props.params} />
      </Suspense>
      <SiteFooter username={index.stats.instagram_username} currentDay={index.stats.current_day_number} />
    </main>
  );
}
