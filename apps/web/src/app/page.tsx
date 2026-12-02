import Link from "next/link";

import { FlipHero } from "@/components/dial/FlipHero";
import { Print } from "@/components/dial/Print";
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
      <FlipHero frames={frames} currentDay={stats.current_day_number} startDate={stats.start_date} />

      {/* Monthly averages */}
      {monthly.length > 0 && (
        <section aria-labelledby="averages" className="mx-auto max-w-[110rem] px-5 pt-24 sm:px-8">
          <SectionHead id="averages" title="Every month, averaged" href="/evolution" link="Face evolution" />
          <ol className="mt-10 grid grid-cols-4 gap-x-3 gap-y-6 sm:grid-cols-6 lg:grid-cols-12">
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
                      className="aspect-square w-full rounded-full object-cover transition-transform duration-500 ease-[var(--ease-shutter)] group-hover:scale-[1.05]"
                    />
                    <span className="mt-3 block text-center font-numeral text-sm tracking-[0.14em] text-silver group-hover:text-edge">
                      {monthName(m).slice(0, 3).toUpperCase()}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {/* Latest */}
      <section aria-labelledby="latest" className="mx-auto max-w-[110rem] px-5 pt-24 sm:px-8">
        <SectionHead id="latest" title="Latest" href="/archive" link={`All ${stats.total_photographs}`} />
        <ol className="mt-10 grid grid-cols-3 gap-2 lg:grid-cols-6">
          {index.latest.slice(0, 6).map((p) => (
            <li key={p.id}>
              <Link href={`/archive/day/${p.day_number}`} className="group block no-underline" aria-label={`Day ${p.day_number}, ${formatDate(p.capture_date)}`}>
                <Print
                  assets={p.assets}
                  lqip={p.lqip}
                  alt=""
                  sizes="(min-width: 1024px) 16vw, 33vw"
                  width={p.width}
                  height={p.height}
                  date={p.capture_date}
                  square
                  stampSize="text-[0.8rem]"
                  imgClassName="aspect-square w-full object-cover transition duration-300 group-hover:brightness-110"
                />
                <span className="numeral mt-2 block text-[1.8rem] font-light text-silver group-hover:text-edge">{p.day_number}</span>
              </Link>
            </li>
          ))}
        </ol>
      </section>

      {/* Film */}
      {films.length > 0 && (
        <section aria-labelledby="films" className="mx-auto max-w-[110rem] px-5 pt-24 sm:px-8">
          <SectionHead id="films" title="The year as a film" href={`/years/${films[0].period_key}`} link={films[0].period_key} />
          <div className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-3">
            {films.map((f) => (
              <figure key={f.id}>
                <video
                  controls
                  preload="none"
                  playsInline
                  poster={annual[f.period_key] ? mediaUrl(annual[f.period_key].storage_key) : undefined}
                  className="aspect-square w-full rounded-[1.5rem] bg-ground-raised"
                >
                  <source src={mediaUrl(f.storage_key)} type="video/mp4" />
                </video>
                <figcaption className="mt-3 text-caption text-dim">
                  {f.period_key}, {String(f.params.count)} days in {Math.round(f.duration_seconds ?? 0)} seconds
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      <SiteFooter username={stats.instagram_username} currentDay={stats.current_day_number} />
    </main>
  );
}

function SectionHead({ id, title, href, link }: { id: string; title: string; href: string; link: string }) {
  return (
    <div className="flex items-baseline justify-between gap-6 border-b border-rebate pb-4">
      <h2 id={id} className="text-[1.9rem] leading-tight sm:text-[2.3rem]">{title}</h2>
      <Link href={href} className="-my-2 shrink-0 py-2 text-caption text-silver no-underline hover:text-edge">{link}</Link>
    </div>
  );
}
