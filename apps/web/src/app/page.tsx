import Link from "next/link";

import { DialHero } from "@/components/dial/DialHero";
import { Print } from "@/components/dial/Print";
import { ShirtRibbon } from "@/components/dial/ShirtRibbon";
import { SiteFooter, SiteHeader } from "@/components/SiteHeader";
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
  const monthly = index.artifacts
    .filter((a) => a.kind === "monthly_composite")
    .sort((a, b) => a.period_key.localeCompare(b.period_key));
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

  const year = Number(frames.at(-1)!.date.slice(0, 4));
  const startYear = Number(stats.start_date.slice(0, 4));
  const yearDays = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
  const todayDay = year === startYear ? stats.current_day_number : null;

  return (
    <main>
      <SiteHeader overlay />
      <DialHero frames={frames} currentDay={stats.current_day_number} startDate={stats.start_date} />

      {/* The count */}
      <section aria-label="The count so far" className="border-y border-rebate">
        <dl className="mx-auto grid max-w-[110rem] grid-cols-1 divide-y divide-rebate px-5 sm:grid-cols-3 sm:divide-x sm:divide-y-0 sm:px-8">
          {[
            [stats.total_photographs, "photographs, every one an unaltered original"],
            [stats.days_documented, `days of ${year} in the archive`],
            [todayDay ? yearDays - todayDay : stats.current_day_number, todayDay ? `days of ${year} still to come` : "days since the first photograph"],
          ].map(([value, label]) => (
            <div key={String(label)} className="py-8 sm:px-8 sm:py-12 sm:first:pl-0">
              <dt className="sr-only">{label}</dt>
              <dd>
                <span className="numeral block text-[5.5rem] font-light sm:text-[7rem]">{value}</span>
                <span className="mt-3 block text-silver">{label}</span>
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {/* The year by what was worn */}
      <section aria-labelledby="worn" className="mx-auto max-w-[110rem] px-5 pt-28 sm:px-8">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-end">
          <h2 id="worn" className="text-[2.6rem] leading-[1.05] sm:text-[3.4rem]">
            The year, in the colour of what was worn.
          </h2>
          <p className="measure text-silver">
            Each stripe is one day, coloured from the shoulders of that day&rsquo;s photograph. Point at a stripe to see the
            face; select it to open the day. Gaps are days still to come.
          </p>
        </div>
        <div className="mt-16">
          <ShirtRibbon frames={frames} year={year} todayDay={todayDay} />
        </div>
      </section>

      {/* Monthly averages */}
      {monthly.length > 0 && (
        <section aria-labelledby="averages" className="mx-auto max-w-[110rem] px-5 pt-32 sm:px-8">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-end">
            <h2 id="averages" className="text-[2.6rem] leading-[1.05] sm:text-[3.4rem]">
              Every month, averaged into one face.
            </h2>
            <p className="measure text-silver">
              Each portrait blends every aligned photograph of its month. Single days carry light and mood; the averages
              keep only what lasted: hair, beard, weight, season.{" "}
              <Link href="/evolution" className="text-paper underline decoration-rebate underline-offset-4 hover:text-edge">
                Watch the face change
              </Link>
            </p>
          </div>
          <ol className="mt-16 grid grid-cols-3 gap-x-4 gap-y-10 sm:grid-cols-4 lg:grid-cols-6">
            {monthly.map((a) => {
              const [y, m] = a.period_key.split("-").map(Number);
              return (
                <li key={a.id}>
                  <Link href={`/archive?y=${y}&m=${m}`} className="group block no-underline">
                    <img
                      src={mediaUrl(a.storage_key)}
                      alt={`Average face of ${monthName(m)} ${y}`}
                      loading="lazy"
                      decoding="async"
                      className="aspect-square w-full rounded-full object-cover transition-transform duration-500 ease-[var(--ease-shutter)] group-hover:scale-[1.04]"
                    />
                    <span className="mt-4 flex items-baseline justify-between gap-2">
                      <span className="font-numeral text-lg tracking-[0.14em] group-hover:text-edge">{monthName(m).toUpperCase()}</span>
                      <span className="text-caption text-dim">{String(a.params.count ?? a.input_count)}</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {/* Latest prints */}
      <section aria-labelledby="latest" className="mx-auto max-w-[110rem] px-5 pt-32 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <h2 id="latest" className="text-[2.6rem] leading-[1.05] sm:text-[3.4rem]">The latest days.</h2>
          <Link href="/archive" className="text-silver underline decoration-rebate underline-offset-4 hover:text-paper">
            All {stats.total_photographs} photographs
          </Link>
        </div>
        <ol className="mt-12 grid grid-cols-2 gap-x-3 gap-y-8 sm:grid-cols-3 lg:grid-cols-6">
          {index.latest.slice(0, 12).map((p) => (
            <li key={p.id}>
              <Link href={`/archive/day/${p.day_number}`} className="group block no-underline">
                <Print
                  assets={p.assets}
                  lqip={p.lqip}
                  alt={`Day ${p.day_number}`}
                  sizes="(min-width: 1024px) 16vw, (min-width: 640px) 33vw, 50vw"
                  width={p.width}
                  height={p.height}
                  date={p.capture_date}
                  square
                  stampSize="text-[0.8rem]"
                  imgClassName="aspect-square w-full object-cover transition duration-300 group-hover:brightness-110"
                />
                <span className="mt-3 flex items-baseline justify-between gap-2">
                  <span className="numeral text-[2.2rem] font-light group-hover:text-edge">{p.day_number}</span>
                  <span className="text-caption text-silver">{formatDate(p.capture_date, { year: false })}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </section>

      {/* Films */}
      {films.length > 0 && (
        <section aria-labelledby="films" className="mx-auto max-w-[110rem] px-5 pt-32 sm:px-8">
          <h2 id="films" className="text-[2.6rem] leading-[1.05] sm:text-[3.4rem]">The film of the year.</h2>
          <div className="mt-12 grid gap-10 lg:grid-cols-2">
            {films.map((f) => (
              <figure key={f.id}>
                <video
                  controls
                  preload="none"
                  playsInline
                  poster={annual[f.period_key] ? mediaUrl(annual[f.period_key].storage_key) : undefined}
                  className="aspect-square w-full rounded-[2rem] bg-ground-raised"
                >
                  <source src={mediaUrl(f.storage_key)} type="video/mp4" />
                </video>
                <figcaption className="mt-4 flex flex-wrap items-baseline justify-between gap-2 text-silver">
                  <Link href={`/years/${f.period_key}`} className="numeral text-[3rem] font-light text-paper no-underline hover:text-edge">
                    {f.period_key}
                  </Link>
                  <span className="text-caption">
                    {String(f.params.count)} days in {Math.round(f.duration_seconds ?? 0)} seconds
                    {f.params.in_progress ? ", still being made" : ""}
                  </span>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      {/* Months */}
      <section aria-labelledby="months" className="mx-auto max-w-[110rem] px-5 pt-32 sm:px-8">
        <h2 id="months" className="text-[2.6rem] leading-[1.05] sm:text-[3.4rem]">By month.</h2>
        <ul className="mt-10 grid grid-cols-2 border-t border-rebate sm:grid-cols-3 lg:grid-cols-4">
          {months.map((m) => {
            const [y, mm] = m.split("-").map(Number);
            const count = photos.filter((p) => p.capture_date.startsWith(m)).length;
            return (
              <li key={m} className="border-b border-rebate">
                <Link href={`/archive?y=${y}&m=${mm}`} className="group flex items-baseline justify-between gap-3 py-4 pr-6 no-underline">
                  <span className="text-lede group-hover:text-edge">{monthName(mm)} {y}</span>
                  <span className="numeral text-2xl text-dim">{count}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <SiteFooter username={stats.instagram_username} currentDay={stats.current_day_number} />
    </main>
  );
}
