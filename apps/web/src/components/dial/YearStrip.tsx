/**
 * The year as a strip of thin bars, one per day: documented days in paper, days without a
 * photograph dim, days still to come faint, the start of each month a little taller, and one
 * day marked in orange. Pure markup, so the home scrubber and the day pages draw the same strip.
 */
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function yearLength(y: number) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365;
}
export function dayOfYear(iso: string): number {
  const d = new Date(`${iso}T00:00:00Z`);
  return Math.round((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1;
}

const W = 4; // units per day

export function StripBars({ year, documented, mark, today, height = 44 }: {
  year: number; documented: Set<number>; mark: number | null; today: number | null; height?: number;
}) {
  const n = yearLength(year);
  const bars: React.ReactNode[] = [];
  for (let s = 0; s < n; s++) {
    const monthStart = new Date(Date.UTC(year, 0, s + 1)).getUTCDate() === 1;
    const has = documented.has(s);
    const future = today !== null && s > today;
    const h = monthStart ? height : has ? height * 0.72 : height * 0.5;
    bars.push(
      <rect
        key={s}
        x={s * W + 0.8}
        y={height - h}
        width={W - 1.6}
        height={h}
        rx={0.6}
        fill={has ? "#f2ece2" : future ? "#243049" : "#3a4560"}
        fillOpacity={has ? 0.55 : 1}
      />,
    );
  }
  return (
    <>
      {bars}
      {today !== null && today !== mark && (
        <rect x={today * W} y={height + 6} width={W} height={5} rx={1} fill="#ff8a2b" fillOpacity={0.45} />
      )}
      {mark !== null && (
        <g className="imprint">
          <rect x={mark * W} y={-8} width={W} height={height + 8} rx={1} fill="#ff8a2b" />
          <rect x={mark * W - W} y={height + 6} width={W * 3} height={5} rx={1} fill="#ff8a2b" />
        </g>
      )}
    </>
  );
}

export function stripViewBox(year: number, height = 44) {
  return `0 -10 ${yearLength(year) * W} ${height + 24}`;
}

export function MonthLabels({ year }: { year: number }) {
  const n = yearLength(year);
  return (
    <div aria-hidden className="relative mt-2 h-4 font-numeral text-[0.75rem] tracking-[0.1em] sm:tracking-[0.14em] text-dim">
      {MONTHS.map((m, k) => (
        <span key={m} className="absolute" style={{ left: `${((dayOfYear(`${year}-${String(k + 1).padStart(2, "0")}-01`) - 1) / n) * 100}%` }}>
          {m.toUpperCase()}
        </span>
      ))}
    </div>
  );
}

/** A static strip for a page about one day. */
export function YearStrip({ days, markDate, today, className }: {
  days: { date: string }[]; markDate: string; today: number | null; className?: string;
}) {
  const year = Number(markDate.slice(0, 4));
  const documented = new Set(days.filter((x) => x.date.startsWith(String(year))).map((x) => dayOfYear(x.date) - 1));
  return (
    <div className={className}>
      <svg viewBox={stripViewBox(year)} preserveAspectRatio="none" className="block h-12 w-full" aria-hidden>
        <StripBars year={year} documented={documented} mark={dayOfYear(markDate) - 1} today={today} />
      </svg>
      <MonthLabels year={year} />
    </div>
  );
}
