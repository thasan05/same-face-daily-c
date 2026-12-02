"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";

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
  const lastPointer = useRef<string>("mouse");

  /** Touch: dragging a finger along a year's band previews the day under it. */
  const scrub = (e: React.PointerEvent<HTMLOListElement>, days: string[]) => {
    lastPointer.current = e.pointerType;
    if (e.pointerType === "mouse") return;
    const r = e.currentTarget.getBoundingClientRect();
    const k = Math.max(0, Math.min(days.length - 1, Math.floor(((e.clientX - r.left) / r.width) * days.length)));
    for (let d = 0; d < days.length; d++) {
      for (const j of [k - d, k + d]) {
        const f = byDate.get(days[j]);
        if (f) return setHover(f);
      }
    }
  };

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
            <input inputMode="numeric" pattern="[0-9]*" value={dayInput} onChange={(e) => setDayInput(e.target.value)}
              className="numeral mt-1 h-12 w-24 border-b border-rebate bg-transparent text-3xl text-paper outline-none focus:border-edge" />
          </label>
          <button className="h-11 rounded-full border border-rebate px-4 text-caption hover:border-edge hover:text-edge">Open day</button>
        </form>
        <form onSubmit={(e) => { e.preventDefault(); setError(null); go(dayFromDate(dateInput)); }} className="flex items-end gap-3">
          <label className="flex flex-col text-caption text-silver">
            Date
            <input type="date" value={dateInput} min={startDate} onChange={(e) => setDateInput(e.target.value)}
              className="mt-1 h-12 border-b border-rebate bg-transparent py-1 text-body text-paper outline-none [color-scheme:dark] focus:border-edge" />
          </label>
          <button className="h-11 rounded-full border border-rebate px-4 text-caption hover:border-edge hover:text-edge">Open date</button>
        </form>
        {error && <p role="alert" className="pb-1 text-caption text-alert">{error}</p>}
        {hover && (
          <div className="ml-auto hidden items-end gap-4 sm:flex" aria-live="polite">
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
            {hover && hover.date.startsWith(String(year)) && (
              <div className="mt-4 flex items-center gap-4 px-5 sm:hidden" aria-live="polite">
                <img src={mediaUrl(hover.t)} alt="" className="size-20 rounded-lg object-cover" />
                <div className="min-w-0 flex-1">
                  <p className="numeral text-4xl leading-none">{hover.d}</p>
                  <p className="mt-1 text-caption text-silver">{formatDate(hover.date)}</p>
                </div>
                <Link href={`/archive/day/${hover.d}`} className="flex h-11 items-center rounded-full border border-edge/70 px-4 text-caption text-edge no-underline">
                  Open
                </Link>
              </div>
            )}
            <div className="scrollbar-none px-5 sm:overflow-x-auto sm:px-8">
              <div className="sm:min-w-[1100px]">
                <ol
                  className="mt-3 flex h-56 touch-pan-y items-stretch overflow-hidden rounded-lg sm:rounded-none"
                  aria-label={`Days of ${year}`}
                  onPointerDown={(e) => scrub(e, days)}
                  onPointerMove={(e) => (e.pointerType !== "mouse" ? scrub(e, days) : undefined)}
                >
                  {days.map((iso) => {
                    const f = byDate.get(iso);
                    const n = dayFromDate(iso);
                    return (
                      <li key={iso} className="min-w-0 flex-1">
                        {f ? (
                          <Link href={`/archive/day/${f.d}`} aria-label={`Day ${f.d}, ${formatDate(iso)}`}
                            onMouseEnter={() => setHover(f)} onFocus={() => setHover(f)}
                            onClick={(e) => lastPointer.current !== "mouse" && e.preventDefault()}
                            draggable={false}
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
                      <li key={m} style={{ flex: len }} className="overflow-hidden border-l border-rebate pl-1 pt-1 text-[0.7rem] sm:pl-1.5 sm:text-caption">
                        <span className="sm:hidden">{monthName(m + 1).slice(0, 1)}</span>
                        <span className="hidden sm:inline">{monthName(m + 1).slice(0, 3)}</span>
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
