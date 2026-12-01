import type { Metadata } from "next";
import Link from "next/link";

import { SiteFooter, SiteHeader } from "@/components/SiteHeader";
import { getIndex } from "@/lib/archive";
import { mediaUrl } from "@/lib/media";

export const metadata: Metadata = { title: "Annual editions" };

export default async function YearsPage() {
  const index = await getIndex();
  const annual = Object.fromEntries(index.artifacts.filter((a) => a.kind === "annual_composite").map((a) => [a.period_key, a]));
  return (
    <main>
      <SiteHeader />
      <div className="px-5 pb-8 pt-12 sm:px-8">
        <h1 className="text-title">Annual editions</h1>
        <p className="measure mt-3 text-silver">Each year gathered into a film, contact sheets and composites.</p>
      </div>
      <ol className="grid gap-10 px-5 sm:px-8 md:grid-cols-2 xl:grid-cols-3">
        {[...index.years].reverse().map((y) => (
          <li key={y.year}>
            <Link href={`/years/${y.year}`} className="group block no-underline">
              {annual[String(y.year)] ? (
                <img src={mediaUrl(annual[String(y.year)].storage_key)} alt={`Composite of ${y.count} photographs from ${y.year}`}
                  className="aspect-square w-full object-cover transition-opacity group-hover:opacity-85" />
              ) : <div className="aspect-square w-full bg-ground-raised" />}
              <p className="mt-3 flex items-baseline justify-between">
                <span className="numeral text-6xl">{y.year}</span>
                <span className="text-caption text-silver">days {y.first_day}–{y.last_day}, {y.count} photographs</span>
              </p>
            </Link>
          </li>
        ))}
      </ol>
      <SiteFooter username={index.stats.instagram_username} />
    </main>
  );
}
