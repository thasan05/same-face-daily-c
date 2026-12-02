"use client";

import { useSyncExternalStore } from "react";

const noop = () => () => {};

/** Day number of today in Dhaka, counting the start date as day 1. */
function dayToday(startDate: string): number {
  const ymd = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date());
  const [y, m, d] = ymd.split("-").map(Number);
  const [sy, sm, sd] = startDate.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(sy, sm - 1, sd)) / 86_400_000) + 1;
}

/** Today's day number, rendered from the published value and corrected to the visitor's clock after hydration. */
export function TodayCount({ startDate, fallback }: { startDate: string; fallback: number }) {
  const day = useSyncExternalStore(noop, () => dayToday(startDate), () => fallback);
  return <>{day}</>;
}
