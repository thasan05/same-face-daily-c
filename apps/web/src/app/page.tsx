import Link from "next/link";

import { Portrait } from "@/components/Portrait";
import { SiteFooter, SiteHeader } from "@/components/SiteHeader";
import { StripHero } from "@/components/Strip";
import { getAllPhotos, getIndex } from "@/lib/archive";
import { formatDate, mediaUrl, monthName } from "@/lib/media";
import { toFrames } from "@/lib/strip";

export default async function Home() {
  const [index, photos] = await Promise.all([getIndex(), getAllPhotos()]);
  const frames = toFrames(photos);
  const { stats } = index;
  const films = index.artifacts.filter((a) => a.kind === "annual_film").sort((a, b) => b.period_key.localeCompare(a.period_key));
  const annual = Object.fromEntries(
    index.artifacts.filter((a) => a.kind === "annual_composite").map((a) => [a.period_key, a]),
  );
  const months = [...new Set(photos.map((p) => p.capture_date.slice(0, 7)))].sort().reverse();

  if (frames.length === 0) {
    return (
      <main className="min-h-screen">
        <SiteHeader />
        <section className="px-5 py-24 sm:px-8">
          <h1 className="text-title">The archive is being prepared</h1>
          <p className="measure mt-4 text-silver">
            Photographs appear here after the first Instagram export has been imported.
          </p>
        </section>
      </main>
    );
  }

  return (
    <main>
      <SiteHeader overlay />
      <StripHero frames={frames} currentDay={stats.current_day_number} />

      <section className="grid gap-12 px-5 pt-20 sm:px-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div>
          <h1 className="text-title">One face, photographed every day since 1&nbsp;January&nbsp;2026.</h1>
        </div>
        <div className="measure space-y-5 text-body">
          <p>
            SAME.FACE.EVERYDAY is a daily self-portrait project. Each photograph is posted to Instagram with its day
            number and date, and this archive keeps them in that order, permanently, at full quality.
          </p>
          <p className="text-silver">
            {stats.total_photographs} photographs across {stats.days_documented} days so far. Today is day{" "}
            {stats.current_day_number}.
          </p>
          <p className="flex flex-wrap gap-x-6 gap-y-2 text-caption">
            <Link href="/archive" className="underline hover:text-edge">Browse the archive</Link>
            <Link href="/compare" className="underline hover:text-edge">Compare two days</Link>
            <Link href="/evolution" className="underline hover:text-edge">See the face change</Link>
          </p>
        </div>
      </section>

      <section aria-labelledby="latest" className="px-5 pt-24 sm:px-8">
        <h2 id="latest" className="text-lede">Latest days</h2>
        <ol className="mt-6 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {index.latest.slice(0, 12).map((p) => (
            <li key={p.id}>
              <Link href={`/archive/day/${p.day_number}`} className="group block no-underline">
                <Portrait
                  assets={p.assets}
                  lqip={p.lqip}
                  alt={`Day ${p.day_number}`}
                  sizes="(min-width: 1024px) 16vw, 33vw"
                  width={p.width}
                  height={p.height}
                  imgClassName="aspect-square w-full object-cover transition-opacity group-hover:opacity-80"
                />
                <span className="mt-2 flex items-baseline justify-between gap-2">
                  <span className="numeral text-2xl">{p.day_number}</span>
                  <span className="text-caption text-silver">{formatDate(p.capture_date, { year: false })}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </section>

      {films.length > 0 && (
        <section aria-labelledby="films" className="px-5 pt-24 sm:px-8">
          <h2 id="films" className="text-lede">Annual films</h2>
          <div className="mt-6 grid gap-8 md:grid-cols-2">
            {films.map((f) => (
              <figure key={f.id}>
                <video
                  controls
                  preload="none"
                  playsInline
                  poster={annual[f.period_key] ? mediaUrl(annual[f.period_key].storage_key) : undefined}
                  className="aspect-square w-full bg-ground-raised"
                >
                  <source src={mediaUrl(f.storage_key)} type="video/mp4" />
                </video>
                <figcaption className="mt-3 flex flex-wrap justify-between gap-2 text-caption text-silver">
                  <Link href={`/years/${f.period_key}`} className="text-body text-paper underline">
                    {f.period_key}
                    {f.params.in_progress ? " (in progress)" : ""}
                  </Link>
                  <span>
                    {String(f.params.count)} photographs, {Math.round(f.duration_seconds ?? 0)} seconds
                  </span>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      <section aria-labelledby="months" className="px-5 pt-24 sm:px-8">
        <h2 id="months" className="text-lede">By month</h2>
        <ul className="mt-6 grid grid-cols-2 gap-x-8 gap-y-2 sm:grid-cols-3 lg:grid-cols-6">
          {months.map((m) => {
            const [y, mm] = m.split("-").map(Number);
            const count = photos.filter((p) => p.capture_date.startsWith(m)).length;
            return (
              <li key={m}>
                <Link href={`/archive?y=${y}&m=${mm}`} className="flex justify-between gap-3 no-underline hover:text-edge">
                  <span>
                    {monthName(mm)} {y}
                  </span>
                  <span className="text-silver">{count}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <SiteFooter username={stats.instagram_username} />
    </main>
  );
}
