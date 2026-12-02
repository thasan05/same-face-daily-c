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
      <div className="sticky top-0 z-20 border-b border-rebate bg-ground/95 backdrop-blur">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-2.5 sm:px-8">
          <nav aria-label="Years" className="-mx-1 flex items-center gap-1 text-caption">
            <Chip on={!y} onClick={() => setParams({ y: null, m: null })}>All</Chip>
            {years.map((yr) => (
              <Chip key={yr} on={y === yr} onClick={() => setParams({ y: String(yr), m: null })}>{String(yr)}</Chip>
            ))}
          </nav>
          <div className="flex items-center gap-3 text-caption sm:ml-auto">
            <div role="group" aria-label="Layout" className="flex rounded-full border border-rebate p-0.5">
              <Chip on={view === "grid"} onClick={() => setParams({ view: null })}>Grid</Chip>
              <Chip on={view === "calendar"} onClick={() => setParams({ view: "calendar" })}>Calendar</Chip>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const n = Number(goTo);
                if (n > 0) router.push(`/archive/day/${n}`);
              }}
              className="flex items-center gap-1.5"
            >
              <label htmlFor="goto" className="sr-only sm:not-sr-only sm:text-silver">Day</label>
              <input id="goto" inputMode="numeric" pattern="[0-9]*" placeholder="Day" value={goTo} onChange={(e) => setGoTo(e.target.value)}
                className="numeral h-10 w-[4.5rem] rounded-full border border-rebate bg-transparent px-3 text-lg text-paper outline-none placeholder:text-dim focus:border-edge sm:w-16" />
              <button type="submit" className="h-10 rounded-full px-3 text-silver hover:text-paper">Go</button>
            </form>
          </div>
        </div>
        {y && (
          <nav aria-label="Months" className="no-scrollbar flex gap-1 overflow-x-auto px-4 pb-2.5 text-caption sm:px-7">
            {monthsOfYear.map((mm) => (
              <Chip key={mm} on={m === mm} onClick={() => setParams({ m: m === mm ? null : String(mm) })}>
                {monthName(mm).slice(0, 3)}
              </Chip>
            ))}
          </nav>
        )}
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
              <ol className="mt-4 grid grid-cols-3 gap-1 sm:grid-cols-5 sm:gap-1.5 md:grid-cols-7 xl:grid-cols-10">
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
      <div className="grid grid-cols-7 gap-1 pb-1 text-[0.8rem] text-dim sm:gap-1.5 sm:text-caption" aria-hidden>
        {WEEKDAYS.map((d) => <div key={d}><span className="sm:hidden">{d.slice(0, 1)}</span><span className="hidden sm:inline">{d}</span></div>)}
      </div>
      <ol className="grid grid-cols-7 gap-1 sm:gap-1.5">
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
                  <span className="absolute left-0 top-0 rounded-br-md bg-ground/80 px-1.5 text-[0.8rem] text-paper sm:text-caption">{d}</span>
                  <span className="numeral absolute bottom-0 right-0 hidden bg-ground/80 px-1.5 pt-0.5 text-base leading-tight text-paper sm:block">{f.d}</span>
                </button>
              ) : (
                <div className="flex aspect-square w-full flex-col justify-between rounded-sm border border-rebate p-1 text-[0.8rem] text-dim sm:p-1.5 sm:text-caption">
                  <span>{d}</span>
                  {dayNumber >= 1 && <span className="numeral hidden self-end text-base sm:block">{dayNumber}</span>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`h-10 shrink-0 rounded-full px-3.5 transition-colors ${on ? "bg-paper text-ground" : "text-silver hover:text-paper"}`}
    >
      {children}
    </button>
  );
}
