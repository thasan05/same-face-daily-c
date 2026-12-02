/** A small, static year dial: every documented day in its colour, and one day marked. */
type Day = { d: number; date: string; c?: string | null };

function doy(iso: string) {
  const d = new Date(`${iso}T00:00:00Z`);
  return Math.round((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000);
}
function len(y: number) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365;
}
function p(r: number, slot: number, n: number) {
  const a = (slot / n) * Math.PI * 2 - Math.PI / 2;
  return [Math.round((100 + r * Math.cos(a)) * 100) / 100, Math.round((100 + r * Math.sin(a)) * 100) / 100];
}

export function MiniDial({ days, markDate, todaySlot, className, children }: {
  days: Day[]; markDate: string; todaySlot?: number | null; className?: string; children?: React.ReactNode;
}) {
  const year = Number(markDate.slice(0, 4));
  const n = len(year);
  const colour = new Map(days.filter((x) => x.date.startsWith(String(year))).map((x) => [doy(x.date), x.c ?? "#a7afc2"]));
  const mark = doy(markDate);
  const [mx1, my1] = p(70, mark + 0.5, n);
  const [mx2, my2] = p(99, mark + 0.5, n);
  return (
    <div className={`relative aspect-square ${className ?? ""}`}>
      <svg viewBox="0 0 200 200" className="absolute inset-0 h-full w-full" aria-hidden>
        {Array.from({ length: n }, (_, s) => {
          const c = colour.get(s);
          const future = todaySlot != null && s > todaySlot;
          const [x1, y1] = p(80, s + 0.5, n);
          const [x2, y2] = p(c ? 94 : future ? 84 : 87, s + 0.5, n);
          return <line key={s} x1={x1} y1={y1} x2={x2} y2={y2} stroke={c ?? (future ? "#243049" : "#3a4560")}
            strokeWidth={c ? 1.1 : 0.6} />;
        })}
        <line x1={mx1} y1={my1} x2={mx2} y2={my2} stroke="#ff8a2b" strokeWidth="2.2" className="imprint" />
      </svg>
      <div className="absolute inset-[18%] flex items-center justify-center">{children}</div>
    </div>
  );
}
