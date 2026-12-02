"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";

import { formatDate, mediaUrl, monthName } from "@/lib/media";
import type { Frame } from "@/lib/strip";

import { Lightbox } from "./Lightbox";

type View = "grid" | "calendar";
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function ArchiveBrowser({ frames, startDate }: { frames: Frame[]; startDate: string }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const years = useMemo(
    () => [...new Set(frames.map((f) => Number(f.date.slice(0, 4))))].sort((a, b) => b - a),
    [frames],
  );
  const y = Number(params.get("y")) || null;
  const m = Number(params.get("m")) || null;
  const view: View = params.get("view") === "calendar" ? "calendar" : "grid";
  const [open, setOpen] = useState<number | null>(null);
  const [goTo, setGoTo] = useState("");

  const setParams = useCallback(
    (next: Record<string, string | null>) => {
      const q = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(next)) {
        if (v === null) q.delete(k);
        else q.set(k, v);
      }
      router.replace(`${pathname}${q.size ? `?${q}` : ""}`, { scroll: false });
    },
    [params, pathname, router],
  );

  const visible = useMemo(
    () => frames.filter((f) => (!y || f.date.startsWith(String(y))) &&
      (!m || Number(f.date.slice(5, 7)) === m)),
    [frames, y, m],
  );
  // Newest first: latest month at the top, latest day first within each month.
  // `visible` stays in day order so the viewer's arrows still step forward in time.
  const months = useMemo(() => {
    const groups = new Map<string, Frame[]>();
    for (let i = visible.length - 1; i >= 0; i--) {
      const f = visible[i];
      const key = f.date.slice(0, 7);
      groups.set(key, [...(groups.get(key) ?? []), f]);
    }
    return [...groups.entries()];
  }, [visible]);
  const monthsOfYear = useMemo(
    () => (y ? [...new Set(frames.filter((f) => f.date.startsWith(String(y))).map((f) => Number(f.date.slice(5, 7))))] : []),
    [frames, y],
  );

  const indexOf = (f: Frame) => visible.indexOf(f);

  return (
    <div>
      <div className="sticky top-0 z-20 flex flex-wrap items-baseline gap-x-8 gap-y-3 border-b border-rebate bg-ground/95 px-5 py-3 backdrop-blur sm:px-8">
        <nav aria-label="Years" className="flex flex-wrap items-baseline gap-x-4 text-caption">
          <button onClick={() => setParams({ y: null, m: null })} aria-pressed={!y}
            className={!y ? "text-paper underline" : "text-silver hover:text-paper"}>All</button>
          {years.map((yr) => (
            <button key={yr} onClick={() => setParams({ y: String(yr), m: null })} aria-pressed={y === yr}
              className={y === yr ? "text-paper underline" : "text-silver hover:text-paper"}>{yr}</button>
          ))}
        </nav>
        {y && (
          <nav aria-label="Months" className="flex flex-wrap items-baseline gap-x-3 text-caption">
            {monthsOfYear.map((mm) => (
              <button key={mm} onClick={() => setParams({ m: m === mm ? null : String(mm) })} aria-pressed={m === mm}
                className={m === mm ? "text-paper underline" : "text-silver hover:text-paper"}>
                {monthName(mm).slice(0, 3)}
              </button>
            ))}
          </nav>
        )}
        <div className="ml-auto flex flex-wrap items-baseline gap-x-5 gap-y-2 text-caption">
          <div role="group" aria-label="Layout" className="flex gap-3">
            <button onClick={() => setParams({ view: null })} aria-pressed={view === "grid"}
              className={view === "grid" ? "text-paper underline" : "text-silver hover:text-paper"}>Grid</button>
            <button onClick={() => setParams({ view: "calendar" })} aria-pressed={view === "calendar"}
              className={view === "calendar" ? "text-paper underline" : "text-silver hover:text-paper"}>Calendar</button>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const n = Number(goTo);
              if (n > 0) router.push(`/archive/day/${n}`);
            }}
            className="flex items-baseline gap-2"
          >
            <label htmlFor="goto" className="text-silver">Day</label>
            <input id="goto" inputMode="numeric" pattern="[0-9]*" value={goTo} onChange={(e) => setGoTo(e.target.value)}
              className="numeral w-16 border-b border-rebate bg-transparent text-lg text-paper outline-none focus:border-edge" />
            <button type="submit" className="text-silver underline hover:text-paper">Go</button>
          </form>
        </div>
      </div>

      <p className="px-5 pt-6 text-caption text-silver sm:px-8" aria-live="polite">
        {visible.length} photographs{y ? ` in ${m ? `${monthName(m)} ` : ""}${y}` : ""}
      </p>

      {months.map(([key, list]) => {
        const [yy, mm] = key.split("-").map(Number);
        return (
          <section key={key} aria-labelledby={`m-${key}`} className="px-5 pt-10 sm:px-8">
            <h2 id={`m-${key}`} className="flex items-baseline gap-4 border-b border-rebate pb-2">
              <span className="text-lede">{monthName(mm)} {yy}</span>
              <span className="numeral text-xl text-silver">{list.at(-1)!.d}–{list[0].d}</span>
            </h2>
            {view === "grid" ? (
              <ol className="mt-4 grid grid-cols-3 gap-1.5 sm:grid-cols-5 md:grid-cols-7 xl:grid-cols-10">
                {list.map((f) => (
                  <li key={f.id}>
                    <button onClick={() => setOpen(indexOf(f))} aria-label={`Day ${f.d}, ${formatDate(f.date)}`}
                      className="group relative block w-full text-left">
                      <img src={mediaUrl(f.t)} alt="" loading="lazy" width={320} height={320}
                        className="aspect-square w-full object-cover transition-opacity group-hover:opacity-75"
                        style={f.lqip ? { backgroundImage: `url(${f.lqip})`, backgroundSize: "cover" } : undefined} />
                      <span className="numeral absolute bottom-0 left-0 bg-ground/80 px-1.5 pt-0.5 text-lg leading-tight text-paper">
                        {f.d}{f.n > 1 ? <sup className="ml-0.5 text-xs">{f.seq}</sup> : null}
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <MonthCalendar year={yy} month={mm} list={list} startDate={startDate} onOpen={(f) => setOpen(indexOf(f))} />
            )}
          </section>
        );
      })}

      {open !== null && <Lightbox frames={visible} index={open} onIndex={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}

function MonthCalendar({ year, month, list, startDate, onOpen }: {
  year: number; month: number; list: Frame[]; startDate: string; onOpen: (f: Frame) => void;
}) {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const offset = (first.getUTCDay() + 6) % 7;
  const byDate = new Map<string, Frame>();
  for (const f of [...list].reverse()) if (!byDate.has(f.date)) byDate.set(f.date, f);
  const start = new Date(`${startDate}T00:00:00Z`);
  const cells = [...Array(offset).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  return (
    <div className="mt-4">
      <div className="grid grid-cols-7 gap-1.5 pb-1 text-caption text-dim" aria-hidden>
        {WEEKDAYS.map((d) => <div key={d}>{d}</div>)}
      </div>
      <ol className="grid grid-cols-7 gap-1.5">
        {cells.map((d, i) => {
          if (d === null) return <li key={`b${i}`} aria-hidden />;
          const iso = `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
          const f = byDate.get(iso);
          const dayNumber = Math.round((Date.UTC(year, month - 1, d) - start.getTime()) / 86_400_000) + 1;
          return (
            <li key={iso} className="relative">
              {f ? (
                <button onClick={() => onOpen(f)} aria-label={`Day ${f.d}, ${formatDate(f.date)}`} className="group block w-full">
                  <img src={mediaUrl(f.t)} alt="" loading="lazy" className="aspect-square w-full object-cover group-hover:opacity-75" />
                  <span className="absolute left-0 top-0 bg-ground/80 px-1.5 text-caption text-paper">{d}</span>
                  <span className="numeral absolute bottom-0 right-0 bg-ground/80 px-1.5 pt-0.5 text-base leading-tight text-paper">{f.d}</span>
                </button>
              ) : (
                <div className="flex aspect-square w-full flex-col justify-between border border-rebate p-1.5 text-caption text-dim">
                  <span>{d}</span>
                  {dayNumber >= 1 && <span className="numeral self-end text-base">{dayNumber}</span>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
