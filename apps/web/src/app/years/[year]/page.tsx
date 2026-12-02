import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";

import { SiteFooter, SiteHeader } from "@/components/SiteHeader";
import { getIndex, getPhotosForYear } from "@/lib/archive";
import { mediaUrl, monthName } from "@/lib/media";

export async function generateStaticParams() {
  const index = await getIndex();
  const years = index.years.map((y) => String(y.year));
  return (years.length ? years : [index.stats.start_date.slice(0, 4)]).map((year) => ({ year }));
}

export async function generateMetadata(props: PageProps<"/years/[year]">): Promise<Metadata> {
  const { year } = await props.params;
  return { title: `${year} edition` };
}

async function Edition({ params }: { params: Promise<{ year: string }> }) {
  const { year } = await params;
  if (!/^\d{4}$/.test(year)) notFound();
  const [index, photos] = await Promise.all([getIndex(), getPhotosForYear(Number(year))]);
  const meta = index.years.find((y) => y.year === Number(year));
  if (!meta) notFound();
  const of = (kind: string) => index.artifacts.filter((a) => a.kind === kind);
  const film = of("annual_film").find((a) => a.period_key === year);
  const annual = of("annual_composite").find((a) => a.period_key === year);
  const timelapse = of("timelapse").find((a) => a.period_key === "all");
  const sheetYear = of("contact_sheet").find((a) => a.period_key === year);
  const sheetsMonth = of("contact_sheet").filter((a) => a.period_key.startsWith(`${year}-`)).sort((a, b) => a.period_key.localeCompare(b.period_key));
  const monthly = of("monthly_composite").filter((a) => a.period_key.startsWith(`${year}-`)).sort((a, b) => a.period_key.localeCompare(b.period_key));
  const days = new Set(photos.map((p) => p.day_number));
  const missing: number[] = [];
  for (let d = meta.first_day; d <= meta.last_day; d++) if (!days.has(d)) missing.push(d);
  const multi = photos.filter((p) => p.day_sequence > 1).length;

  return (
    <>
      <div className="grid gap-10 px-5 pt-12 sm:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <h1 className="numeral text-[34vw] font-light leading-none sm:text-[16rem]">{year}</h1>
          <dl className="mt-8 grid max-w-md grid-cols-[1fr_auto] gap-y-2 text-body">
            <dt className="text-silver">Photographs</dt><dd className="numeral text-2xl">{photos.length}</dd>
            <dt className="text-silver">Days documented</dt><dd className="numeral text-2xl">{days.size}</dd>
            <dt className="text-silver">Day numbers</dt><dd className="numeral text-2xl">{meta.first_day}–{meta.last_day}</dd>
            <dt className="text-silver">Days not in the archive</dt><dd className="numeral text-2xl">{missing.length}</dd>
            {multi > 0 && <><dt className="text-silver">Extra photographs on the same day</dt><dd className="numeral text-2xl">{multi}</dd></>}
          </dl>
          {missing.length > 0 && missing.length <= 30 && (
            <p className="mt-4 text-caption text-silver">
              Missing: {missing.map((d, i) => (
                <span key={d}>{i > 0 && ", "}<Link href={`/archive/day/${d}`} className="inline-block py-2 underline">{d}</Link></span>
              ))}
            </p>
          )}
        </div>
        {film ? (
          <figure>
            <video controls preload="metadata" playsInline poster={annual ? mediaUrl(annual.storage_key) : undefined}
              className="aspect-square w-full bg-ground-raised">
              <source src={mediaUrl(film.storage_key)} type="video/mp4" />
            </video>
            <figcaption className="mt-2 text-caption text-silver">
              The {year} film{film.params.in_progress ? " (in progress, updated after each import)" : ""}:
              {" "}{Math.round(film.duration_seconds ?? 0)} seconds, {String(film.params.count)} photographs.
            </figcaption>
          </figure>
        ) : annual ? (
          <img src={mediaUrl(annual.storage_key)} alt={`Composite of the year ${year}`} className="aspect-square w-full object-cover" />
        ) : null}
      </div>

      {monthly.length > 0 && (
        <section aria-labelledby="mc" className="px-5 pt-20 sm:px-8">
          <h2 id="mc" className="text-lede">Month by month</h2>
          <p className="mt-2 text-caption text-silver">Each image is a composite of every aligned photograph from that month.</p>
          <ol className="mt-6 grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {monthly.map((a) => (
              <li key={a.id}>
                <img src={mediaUrl(a.storage_key)} alt={`Composite of ${a.input_count} photographs`} loading="lazy" className="aspect-square w-full object-cover" />
                <p className="mt-1 text-caption">{monthName(Number(a.period_key.slice(5, 7)))}</p>
              </li>
            ))}
          </ol>
        </section>
      )}

      {(sheetYear || sheetsMonth.length > 0) && (
        <section aria-labelledby="cs" className="px-5 pt-20 sm:px-8">
          <h2 id="cs" className="text-lede">Contact sheets</h2>
          {sheetYear && (
            <a href={mediaUrl(sheetYear.storage_key)} className="mt-6 block">
              <img src={mediaUrl(sheetYear.storage_key)} alt={`Contact sheet of every photograph from ${year}`} loading="lazy" className="w-full" />
            </a>
          )}
          <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-caption">
            {sheetsMonth.map((a) => (
              <li key={a.id}><a href={mediaUrl(a.storage_key)} className="inline-block py-2 underline hover:text-edge">{monthName(Number(a.period_key.slice(5, 7)))}</a></li>
            ))}
          </ul>
        </section>
      )}

      {timelapse && (
        <section aria-labelledby="tl" className="px-5 pt-20 sm:px-8">
          <h2 id="tl" className="text-lede">Complete timelapse</h2>
          <video controls preload="none" playsInline className="mt-6 aspect-square w-full max-w-2xl bg-ground-raised">
            <source src={mediaUrl(timelapse.storage_key)} type="video/mp4" />
          </video>
          <p className="mt-2 text-caption text-silver">Every aligned photograph since day 1, {Math.round(timelapse.duration_seconds ?? 0)} seconds.</p>
        </section>
      )}
    </>
  );
}

export default async function YearPage(props: PageProps<"/years/[year]">) {
  const index = await getIndex();
  return (
    <main>
      <SiteHeader />
      <Suspense fallback={<p className="px-5 pt-12 text-silver sm:px-8">Loading…</p>}>
        <Edition params={props.params} />
      </Suspense>
      <SiteFooter username={index.stats.instagram_username} />
    </main>
  );
}
