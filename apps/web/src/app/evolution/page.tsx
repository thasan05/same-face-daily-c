import type { Metadata } from "next";

import { EvolutionView } from "@/components/EvolutionView";
import { SiteFooter, SiteHeader } from "@/components/SiteHeader";
import { getAllPhotos, getIndex, getRolling } from "@/lib/archive";
import { mediaUrl, monthName } from "@/lib/media";
import { toFrames } from "@/lib/strip";

export const metadata: Metadata = { title: "Face evolution" };

export default async function EvolutionPage() {
  const [index, photos] = await Promise.all([getIndex(), getAllPhotos()]);
  const windows = Object.keys(index.rolling).map(Number);
  const rollingEntries = await Promise.all(windows.map(async (w) => [String(w), await getRolling(w)] as const));
  const rolling = Object.fromEntries(rollingEntries);
  const monthly = index.artifacts.filter((a) => a.kind === "monthly_composite").sort((a, b) => a.period_key.localeCompare(b.period_key));
  const annual = index.artifacts.filter((a) => a.kind === "annual_composite").sort((a, b) => a.period_key.localeCompare(b.period_key));
  const frames = toFrames(photos);

  return (
    <main>
      <SiteHeader />
      <div className="px-5 pb-8 pt-12 sm:px-8">
        <h1 className="text-title">Face evolution</h1>
        <p className="measure mt-3 text-silver">
          Averages smooth away the noise of single days (light, expression, angle) and show slower change: hair,
          beard, weight, season. Everything on this page except the originals is a computed composite.
        </p>
      </div>

      {frames.length > 0 && <EvolutionView frames={frames} rolling={rolling} />}

      {monthly.length > 0 && (
        <section aria-labelledby="monthly" className="px-5 pt-20 sm:px-8">
          <h2 id="monthly" className="text-lede">Monthly composites</h2>
          <ol className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {monthly.map((a) => {
              const [y, m] = a.period_key.split("-").map(Number);
              return (
                <li key={a.id}>
                  <figure>
                    <img src={mediaUrl(a.storage_key)} alt={`Composite of ${a.input_count} photographs from ${monthName(m)} ${y}`}
                      loading="lazy" className="aspect-square w-full object-cover" />
                    <figcaption className="mt-2 text-caption">
                      {monthName(m)} {y}
                      <span className="block text-silver">composite of {a.input_count}</span>
                    </figcaption>
                  </figure>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      {annual.length > 0 && (
        <section aria-labelledby="annual" className="px-5 pt-20 sm:px-8">
          <h2 id="annual" className="text-lede">Annual composites</h2>
          <div className="mt-6 grid gap-6 md:grid-cols-2">
            {annual.map((a) => (
              <figure key={a.id}>
                <img src={mediaUrl(a.storage_key)} alt={`Composite of ${a.input_count} photographs from ${a.period_key}`}
                  loading="lazy" className="aspect-square w-full object-cover" />
                <figcaption className="mt-2 text-caption text-silver">
                  {a.period_key}: composite of {a.input_count} photographs
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}
      <SiteFooter username={index.stats.instagram_username} />
    </main>
  );
}
