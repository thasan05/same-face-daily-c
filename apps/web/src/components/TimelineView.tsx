"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { formatDate, mediaUrl, monthName } from "@/lib/media";
import type { Frame } from "@/lib/strip";

/**
 * Slit-scan timeline: one row per year, one thin vertical slice of the face per calendar day.
 * Hover or focus a slice to preview it; click to open the day. Gaps are days not in the archive.
 */
export function TimelineView({ frames, startDate, currentDay }: { frames: Frame[]; startDate: string; currentDay: number }) {
  const router = useRouter();
  const byDate = useMemo(() => new Map(frames.map((f) => [f.date, f])), [frames]);
  const years = useMemo(() => [...new Set(frames.map((f) => Number(f.date.slice(0, 4))))], [frames]);
  const [hover, setHover] = useState<Frame | null>(frames.at(-1) ?? null);
  const [dayInput, setDayInput] = useState("");
  const [dateInput, setDateInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const start = new Date(`${startDate}T00:00:00Z`).getTime();

  const dayFromDate = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - start) / 86_400_000) + 1;

  function go(n: number) {
    if (!Number.isFinite(n) || n < 1 || n > currentDay) {
      setError(`Choose a day between 1 and ${currentDay}.`);
      return;
    }
    router.push(`/archive/day/${n}`);
  }

  return (
    <div>
      <div className="flex flex-wrap items-end gap-x-10 gap-y-4 px-5 sm:px-8">
        <form onSubmit={(e) => { e.preventDefault(); setError(null); go(Number(dayInput)); }} className="flex items-end gap-3">
          <label className="flex flex-col text-caption text-silver">
            Day number
            <input inputMode="numeric" value={dayInput} onChange={(e) => setDayInput(e.target.value)}
              className="numeral mt-1 w-24 border-b border-rebate bg-transparent text-3xl text-paper outline-none focus:border-edge" />
          </label>
          <button className="pb-1 text-caption underline hover:text-edge">Open day</button>
        </form>
        <form onSubmit={(e) => { e.preventDefault(); setError(null); go(dayFromDate(dateInput)); }} className="flex items-end gap-3">
          <label className="flex flex-col text-caption text-silver">
            Date
            <input type="date" value={dateInput} min={startDate} onChange={(e) => setDateInput(e.target.value)}
              className="mt-1 border-b border-rebate bg-transparent py-1 text-body text-paper outline-none [color-scheme:dark] focus:border-edge" />
          </label>
          <button className="pb-1 text-caption underline hover:text-edge">Open date</button>
        </form>
        {error && <p role="alert" className="pb-1 text-caption text-alert">{error}</p>}
        {hover && (
          <div className="ml-auto flex items-end gap-4" aria-live="polite">
            <img src={mediaUrl(hover.t)} alt="" className="h-24 w-24 object-cover" />
            <div>
              <p className="numeral text-5xl">{hover.d}</p>
              <p className="text-caption text-silver">{formatDate(hover.date)}</p>
            </div>
          </div>
        )}
      </div>

      {years.map((year) => {
        const days: string[] = [];
        for (let t = Date.UTC(year, 0, 1); t < Date.UTC(year + 1, 0, 1); t += 86_400_000) {
          days.push(new Date(t).toISOString().slice(0, 10));
        }
        return (
          <section key={year} aria-labelledby={`y${year}`} className="mt-12">
            <h2 id={`y${year}`} className="px-5 text-lede sm:px-8">{year}</h2>
            <div className="scrollbar-none overflow-x-auto px-5 sm:px-8">
              <div className="min-w-[1100px]">
                <ol className="mt-3 flex h-56 items-stretch" aria-label={`Days of ${year}`}>
                  {days.map((iso) => {
                    const f = byDate.get(iso);
                    const n = dayFromDate(iso);
                    return (
                      <li key={iso} className="min-w-0 flex-1">
                        {f ? (
                          <Link href={`/archive/day/${f.d}`} aria-label={`Day ${f.d}, ${formatDate(iso)}`}
                            onMouseEnter={() => setHover(f)} onFocus={() => setHover(f)}
                            className="block h-full bg-cover bg-center outline-offset-0 hover:brightness-125 focus-visible:outline-edge"
                            style={{ backgroundImage: `url(${mediaUrl(f.t)})` }} />
                        ) : (
                          <span className={`block h-full ${n >= 1 && n <= currentDay ? "bg-rebate/40" : ""}`}
                            title={n >= 1 && n <= currentDay ? `Day ${n}: not in the archive` : undefined} />
                        )}
                      </li>
                    );
                  })}
                </ol>
                <ol className="flex border-t border-rebate text-caption text-dim" aria-hidden>
                  {Array.from({ length: 12 }, (_, m) => {
                    const len = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();
                    return (
                      <li key={m} style={{ flex: len }} className="border-l border-rebate pl-1.5 pt-1">
                        {monthName(m + 1).slice(0, 3)}
                      </li>
                    );
                  })}
                </ol>
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}
