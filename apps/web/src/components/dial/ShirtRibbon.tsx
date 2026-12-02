"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { formatDate, mediaUrl } from "@/lib/media";
import type { Frame } from "@/lib/strip";

/** The year as a ribbon: one stripe per day, in the colour of what was worn that day. */
export function ShirtRibbon({ frames, year, todayDay }: { frames: Frame[]; year: number; todayDay: number | null }) {
  const days = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
  const byDoy = useMemo(() => {
    const m = new Map<number, Frame>();
    for (const f of frames) {
      if (!f.date.startsWith(String(year))) continue;
      const d = new Date(`${f.date}T00:00:00Z`);
      m.set(Math.round((d.getTime() - Date.UTC(year, 0, 1)) / 86400000), f);
    }
    return m;
  }, [frames, year]);
  const [hover, setHover] = useState<number | null>(null);
  const hf = hover !== null ? byDoy.get(hover) : undefined;
  const months = Array.from({ length: 12 }, (_, k) => {
    const s = Math.round((Date.UTC(year, k, 1) - Date.UTC(year, 0, 1)) / 86400000);
    return { k, left: (s / days) * 100 };
  });

  return (
    <div className="relative">
      <div
        className="relative flex h-40 w-full sm:h-56"
        role="img"
        aria-label={`${byDoy.size} days of ${year}, each drawn in the colour worn that day.`}
        onPointerLeave={() => setHover(null)}
      >
        {Array.from({ length: days }, (_, s) => {
          const f = byDoy.get(s);
          const future = todayDay !== null && s > todayDay - 1;
          const style = f
            ? { background: f.c ?? "#a7afc2" }
            : { background: future ? "transparent" : "#1b2438", boxShadow: future ? "inset 0 -1px 0 #243049" : undefined };
          const inner = <span className="block h-full w-full transition-transform duration-150 ease-out group-hover:scale-y-[1.12]" style={style} />;
          return f ? (
            <Link key={s} href={`/archive/day/${f.d}`} tabIndex={-1} aria-hidden className="group block h-full flex-1"
              onPointerEnter={() => setHover(s)}>
              {inner}
            </Link>
          ) : (
            <span key={s} aria-hidden className="block h-full flex-1" onPointerEnter={() => setHover(null)}>{inner}</span>
          );
        })}
        {hf && hover !== null && (
          <div
            className="pointer-events-none absolute bottom-full z-10 mb-4 w-36 -translate-x-1/2 sm:w-44"
            style={{ left: `${Math.min(92, Math.max(8, ((hover + 0.5) / days) * 100))}%` }}
          >
            <img src={mediaUrl(hf.face?.["384"] ?? hf.t)} alt="" className="aspect-square w-full rounded-full object-cover ring-2 ring-ground" />
            <p className="mt-2 text-center text-caption">
              <span className="numeral mr-2 text-2xl">{hf.d}</span>
              <span className="text-silver">{formatDate(hf.date, { year: false })}</span>
            </p>
          </div>
        )}
      </div>
      <div aria-hidden className="relative mt-3 h-5 text-caption text-dim">
        {months.map((m) => (
          <span key={m.k} className="absolute font-numeral tracking-[0.12em]" style={{ left: `${m.left}%` }}>
            {["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][m.k]}
          </span>
        ))}
      </div>
    </div>
  );
}
