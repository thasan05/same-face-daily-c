import type { Metadata } from "next";
import Link from "next/link";

import { Print } from "@/components/dial/Print";
import { SiteFooter, SiteHeader } from "@/components/SiteHeader";
import { getAllPhotos, getIndex } from "@/lib/archive";
import { formatDate } from "@/lib/media";
import type { Photo } from "@/lib/types";

export const metadata: Metadata = { title: "About" };

const OPENING = [
  "On January 1, 2026, an ordinary idea began: take a photograph of the same face every single day.",
  "No elaborate setup. No perfect lighting. No carefully planned backgrounds. Just one photograph, one day at a time.",
  "At first, it was simply a way to document everyday life. But somewhere along the way, it became something more interesting.",
  "Think about it. You see your own face almost every day, yet you rarely notice it changing. The little differences are almost invisible when you’re living through them. A different haircut. A tired expression. A new smile. A different version of yourself that you probably wouldn’t have noticed otherwise.",
  "Same Face Daily is an attempt to make those little changes visible.",
];

const CHAPTERS: { title: string; paragraphs: string[] }[] = [
  {
    title: "More than just photographs",
    paragraphs: [
      "This isn’t a beauty transformation project, a photography challenge, or an attempt to look better every day.",
      "Some days the lighting is terrible. Some photographs are better than others. Some days you look happy, other days you don’t. That’s part of the point.",
      "The photographs aren’t meant to represent perfect days. They’re meant to represent actual ones.",
      "Over time, these individual moments become a visual record of a person moving through life. A record that might be interesting to revisit after a year, five years, or even decades.",
    ],
  },
  {
    title: "Why keep an archive?",
    paragraphs: [
      "Because memories are unreliable, and time has a habit of moving faster than we realise.",
      "A photograph can bring back a moment you had almost forgotten. A collection of photographs can show you things that a single memory never could.",
      "This archive brings those photographs together, in chronological order, so that the passage of time becomes something you can actually see.",
      "Every original photograph is preserved. Comparisons and visual experiments are built from those originals, without reshaping the face or manufacturing changes.",
      "Nothing here needs to be perfect. It just needs to be real.",
    ],
  },
  {
    title: "And perhaps, one day…",
    paragraphs: [
      "Perhaps years from now, looking back at these photographs will feel a little like opening an old diary.",
      "There will be days worth remembering, days that meant nothing at the time, and days whose significance will only become clear much later.",
      "The face might look familiar, but the person behind it will have lived through an awful lot.",
      "And that’s what makes this interesting.",
    ],
  },
];

function Photograph({ p, sizes, priority, stamp }: { p: Photo; sizes: string; priority?: boolean; stamp?: string }) {
  return (
    <Print
      assets={p.assets}
      lqip={p.lqip}
      alt={`Day ${p.day_number}, ${formatDate(p.capture_date)}`}
      sizes={sizes}
      width={p.width}
      height={p.height}
      date={p.capture_date}
      priority={priority}
      square
      stampSize={stamp}
      className="overflow-hidden rounded-[1.25rem]"
    />
  );
}

export default async function AboutPage() {
  const [index, photos] = await Promise.all([getIndex(), getAllPhotos()]);
  const { stats } = index;
  const custom = index.about?.trim();
  const byDay = new Map<number, Photo>();
  for (const p of photos) if (!byDay.has(p.day_number)) byDay.set(p.day_number, p);
  const first = byDay.get(1) ?? photos[0];
  const latest = photos.at(-1);
  const passage = [...new Set([1, 100, 200, latest?.day_number ?? 0])]
    .map((d) => byDay.get(d))
    .filter((p): p is Photo => Boolean(p));
  const opening = custom ? custom.split(/\n\s*\n/) : OPENING;

  return (
    <main>
      <SiteHeader />

      {/* Opening */}
      <header className="mx-auto grid max-w-[90rem] items-end gap-10 px-5 pt-14 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:pt-20">
        {first && (
          <figure>
            <Photograph p={first} sizes="(min-width: 1024px) 40vw, 92vw" priority stamp="text-[1.4rem]" />
            <figcaption className="mt-3 text-caption text-dim">Day {first.day_number}, {formatDate(first.capture_date)}</figcaption>
          </figure>
        )}
        <div className="pb-8">
          <p className="text-caption text-silver">About Same Face Daily</p>
          <h1 className="mt-5 text-[3rem] leading-[1.02] sm:text-[4.4rem] lg:text-[5.2rem]">
            The same face. A different day.
          </h1>
          <p className="mt-6 text-[1.5rem] italic leading-snug text-silver sm:text-[1.9rem]">A little more time gone.</p>
        </div>
      </header>

      {/* The story */}
      <section className="mx-auto max-w-[90rem] px-5 pt-24 sm:px-8">
        <div className="measure mx-auto space-y-6 text-[1.2rem] leading-[1.75] text-paper/90 lg:ml-[calc(45%+1.5rem)] lg:mr-0">
          {opening.map((p, i) => (
            <p key={i} className={i === opening.length - 1 && !custom ? "pt-2 text-[1.45rem] italic leading-snug text-paper" : undefined}>
              {p}
            </p>
          ))}
        </div>
      </section>

      {/* The passage of time */}
      {passage.length > 1 && (
        <section aria-label="The passage of time" className="mx-auto max-w-[90rem] px-5 pt-28 sm:px-8">
          <ol className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {passage.map((p) => (
              <li key={p.id}>
                <Link href={`/archive/day/${p.day_number}`} className="group block no-underline">
                  <Photograph p={p} sizes="(min-width: 640px) 22vw, 46vw" stamp="text-[0.85rem]" />
                  <span className="mt-3 flex items-baseline justify-between gap-3">
                    <span className="numeral text-[2.2rem] font-light group-hover:text-edge">{p.day_number}</span>
                    <span className="text-caption text-dim">{formatDate(p.capture_date)}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* Chapters, with the three words between the first and the rest */}
      {CHAPTERS.map((c, i) => (
        <div key={c.title}>
          <section aria-labelledby={`ch-${i}`} className="mx-auto grid max-w-[90rem] gap-6 px-5 pt-28 sm:px-8 lg:grid-cols-[minmax(0,9fr)_minmax(0,11fr)]">
            <h2 id={`ch-${i}`} className="text-[2rem] leading-tight sm:text-[2.6rem]">{c.title}</h2>
            <div className="measure space-y-6 text-[1.2rem] leading-[1.75] text-paper/90">
              {c.paragraphs.map((p, j) => (
                <p key={j} className={j === c.paragraphs.length - 1 ? "italic text-paper" : undefined}>{p}</p>
              ))}
            </div>
          </section>
          {i === 0 && (
            <p aria-label="Time, identity, memory" className="mx-auto mt-28 max-w-[90rem] px-5 text-center font-numeral text-[clamp(2.4rem,8.5vw,8rem)] font-light leading-none tracking-[0.08em] sm:px-8">
              TIME <span className="text-edge">·</span> IDENTITY <span className="text-edge">·</span> MEMORY
            </p>
          )}
        </div>
      ))}

      {/* Closing */}
      {latest && (
        <section aria-labelledby="closing" className="mx-auto grid max-w-[90rem] items-center gap-10 px-5 pt-32 sm:px-8 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
          <div>
            <h2 id="closing" className="text-[2.6rem] leading-[1.05] sm:text-[3.6rem] lg:text-[4.2rem]">
              Same face. Different days. A lifetime in between.
            </h2>
            <p className="measure mt-8 text-silver">
              Started January 1, 2026. One photograph every day. An ongoing experiment in time, identity, and the little
              changes we rarely notice.
            </p>
          </div>
          <Link href={`/archive/day/${latest.day_number}`} className="group block no-underline">
            <Photograph p={latest} sizes="(min-width: 1024px) 36vw, 92vw" stamp="text-[1.2rem]" />
            <span className="mt-3 block text-caption text-dim group-hover:text-paper">
              Day {latest.day_number}, {formatDate(latest.capture_date)}
            </span>
          </Link>
        </section>
      )}

      {/* How the archive works */}
      <section id="how" aria-labelledby="how-title" className="mx-auto mt-36 max-w-[90rem] border-t border-rebate px-5 pt-14 sm:px-8">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,9fr)_minmax(0,11fr)]">
          <h2 id="how-title" className="text-lede">How the archive works</h2>
          <div className="measure space-y-4 text-caption leading-relaxed text-silver">
            <p>
              Once a month Instagram exports the account&apos;s photographs and captions. The archive reads each export,
              keeps every original file unchanged, and places each photograph by the day number and date written in its
              caption. Day numbers continue across years: day 365 is 31 December 2026 and day 366 is 1 January 2027.
            </p>
            <p>
              When a caption disagrees with the calendar, nothing is corrected automatically. The photograph waits for
              review, and any correction is recorded with who made it and why. The original caption is always kept.
            </p>
            <p>
              Instagram removes camera information from uploaded photographs, so the archive does not claim to know the
              exact moment a photograph was taken. It shows the date stated in the caption and the time it was posted.
            </p>
            <p>
              Every photograph in the archive, timeline and wall is an original. Averages, monthly and annual composites,
              contact sheets and films are computed from those originals and are labelled wherever they appear. Faces are
              lined up by rotating, scaling and moving the whole photograph, never by reshaping the face. Photographs
              that cannot be aligned this way are left out of composites rather than distorted. No image on this site is
              generated by AI.
            </p>
            <p>
              {stats.total_photographs} photographs across {stats.days_documented} days are in the archive today.
            </p>
          </div>
        </div>
      </section>

      <SiteFooter username={stats.instagram_username} />
    </main>
  );
}
