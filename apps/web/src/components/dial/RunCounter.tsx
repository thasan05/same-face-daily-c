"use client";

import { useSyncExternalStore } from "react";

import { imprintText, Segments } from "./Segments";

const DAY = 86_400_000;
const noop = () => () => {};
const utc = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dhakaToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());

/**
 * How long the project has been running: this calendar year as a line from 1 January to
 * 31 December, filled up to today, and the number of days since the first photograph in the
 * same orange camera-back digits as the date imprints. Uses the published day number on the
 * server and the visitor's clock (in Dhaka time) after hydration.
 */
export function RunCounter({ startDate, fallback }: { startDate: string; fallback: number }) {
  const today = useSyncExternalStore(noop, dhakaToday, () => iso(utc(startDate) + (fallback - 1) * DAY));
  const day = Math.round((utc(today) - utc(startDate)) / DAY) + 1;
  const year = Number(today.slice(0, 4));
  const jan1 = Date.UTC(year, 0, 1);
  const yearDays = Math.round((Date.UTC(year + 1, 0, 1) - jan1) / DAY);
  const pct = ((Math.round((utc(today) - jan1) / DAY) + 1) / yearDays) * 100;
  const months = Array.from({ length: 11 }, (_, i) => ((Date.UTC(year, i + 1, 1) - jan1) / DAY / yearDays) * 100);
  const startLabel = new Date(utc(startDate)).toLocaleDateString("en-US", {
    month: "short", day: "2-digit", year: "numeric", timeZone: "UTC",
  });

  return (
    <div className="max-w-[34rem]">
      <div className="flex items-center gap-3" aria-hidden>
        <Segments text={imprintText(`${year}-01-01`)} className="imprint shrink-0 text-[1.05rem]" />
        <div className="relative h-px flex-1 bg-rebate">
          {months.map((m) => (
            <span key={m} className="absolute top-0 h-[5px] w-px -translate-y-1/2 bg-rebate" style={{ left: `${m.toFixed(2)}%` }} />
          ))}
          <span
            className="run-fill absolute inset-y-0 left-0 bg-edge shadow-[0_0_8px_rgb(255_138_43/0.7)]"
            style={{ width: `${pct.toFixed(2)}%` }}
          />
          <span
            className="run-dot absolute top-1/2 size-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-edge shadow-[0_0_0_4px_rgb(255_138_43/0.15),0_0_14px_rgb(255_138_43/0.8)]"
            style={{ left: `${pct.toFixed(2)}%` }}
          />
        </div>
        <Segments text={imprintText(`${year}-12-31`)} className="shrink-0 text-[1.05rem] text-dim" />
      </div>
      <p className="mt-6 flex items-end gap-4">
        <Segments text={String(day)} className="imprint text-[3.4rem]" title={`Day ${day}`} />
        <span className="pb-0.5 leading-snug text-silver">
          days and counting
          <br />
          <span className="text-dim">since {startLabel}</span>
        </span>
      </p>
    </div>
  );
}
