"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { TodayCount } from "@/components/TodayCount";
import { formatDate, mediaUrl } from "@/lib/media";
import type { Frame } from "@/lib/strip";

import { imprintText, Segments } from "./Segments";

/**
 * The home page: a year drawn as a dial of days around the face. Every documented day is a tick
 * in the colour of what was worn; the face in the aperture is that day's, aligned so the eyes never
 * move. Moving the pointer (or a finger, or the arrow keys) around the dial moves through the year.
 */

const C = 500; // centre of the 1000-unit viewBox
const R_FACE = 318;
const R_IN = 352;
const R_OUT = 410;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function dayOfYear(iso: string): number {
  const d = new Date(`${iso}T00:00:00Z`);
  return Math.round((d.getTime() - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1;
}
function yearLength(y: number) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365;
}
function polar(r: number, slot: number, n: number) {
  const a = (slot / n) * Math.PI * 2 - Math.PI / 2;
  // rounded, so server and browser produce identical markup
  return [Math.round((C + r * Math.cos(a)) * 100) / 100, Math.round((C + r * Math.sin(a)) * 100) / 100] as const;
}
function faceKey(f: Frame, size: "384" | "768") {
  return f.face?.[size] ?? null;
}

type Props = { frames: Frame[]; currentDay: number; startDate: string };

export function DialHero({ frames: all, currentDay, startDate }: Props) {
  const router = useRouter();
  const latest = all.at(-1)!;
  const year = Number(latest.date.slice(0, 4));
  const n = yearLength(year);
  const frames = useMemo(() => all.filter((f) => f.date.startsWith(String(year))), [all, year]);
  const bySlot = useMemo(() => {
    const m = new Map<number, number>();
    frames.forEach((f, i) => m.set(dayOfYear(f.date) - 1, i));
    return m;
  }, [frames]);
  const [i, setI] = useState(frames.length - 1);
  const [shown, setShown] = useState<string | null>(null); // image currently in the aperture
  const svgRef = useRef<SVGSVGElement>(null);
  const loaded = useRef(new Set<string>());
  const frame = frames[i];

  // Today, in the same year: where the archive will be once the next export arrives.
  const startYear = Number(startDate.slice(0, 4));
  const [sy, sm, sd] = startDate.split("-").map(Number);
  const startLabel = new Date(Date.UTC(sy, sm - 1, sd)).toLocaleDateString("en-US", {
    month: "short", day: "2-digit", year: "numeric", timeZone: "UTC",
  });
  const todaySlot = startYear === year ? currentDay - 1 : null;

  // Show the face: 384px while scrubbing, 768px once the pointer rests. Keep the previous face
  // on screen until the next one has loaded, so scrubbing never flashes empty.
  useEffect(() => {
    const small = faceKey(frame, "384") ?? frame.t;
    const big = faceKey(frame, "768") ?? frame.hero.find((a) => a.f === "jpeg" && a.w >= 640)?.k ?? small;
    let cancelled = false;
    const show = (k: string) => {
      const url = mediaUrl(k);
      if (loaded.current.has(url)) return void requestAnimationFrame(() => !cancelled && setShown(url));
      const img = new Image();
      img.onload = () => {
        loaded.current.add(url);
        if (!cancelled) setShown(url);
      };
      img.src = url;
    };
    show(small);
    const t = setTimeout(() => show(big), 260);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [frame]);

  // Once the page is idle, quietly fetch the small faces of every day so scrubbing is instant.
  useEffect(() => {
    const keys = frames.map((f) => faceKey(f, "384") ?? f.t);
    let k = keys.length - 1;
    let handle = 0;
    const ric = typeof window.requestIdleCallback === "function";
    const idle = (cb: () => void): number => (ric ? window.requestIdleCallback(cb, { timeout: 1500 }) : window.setTimeout(cb, 200));
    const step = () => {
      for (let b = 0; b < 6 && k >= 0; b++, k--) {
        const url = mediaUrl(keys[k]);
        if (loaded.current.has(url)) continue;
        const img = new Image();
        img.onload = () => loaded.current.add(url);
        img.src = url;
      }
      if (k >= 0) handle = idle(step);
    };
    const start = window.setTimeout(() => (handle = idle(step)), 1800);
    return () => {
      clearTimeout(start);
      if (ric) window.cancelIdleCallback(handle);
      else clearTimeout(handle);
    };
  }, [frames]);

  const pickAt = useCallback(
    (clientX: number, clientY: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const r = svg.getBoundingClientRect();
      const x = ((clientX - r.left) / r.width) * 1000 - C;
      const y = ((clientY - r.top) / r.height) * 1000 - C;
      let a = Math.atan2(y, x) + Math.PI / 2;
      if (a < 0) a += Math.PI * 2;
      let slot = Math.floor((a / (Math.PI * 2)) * n);
      // snap to the nearest documented day
      for (let d = 0; d < n; d++) {
        for (const s of [slot - d, slot + d]) {
          if (bySlot.has(s)) {
            slot = s;
            setI(bySlot.get(s)!);
            return;
          }
        }
      }
    },
    [bySlot, n],
  );

  const onKey = (e: React.KeyboardEvent) => {
    const go = (j: number) => setI(Math.max(0, Math.min(frames.length - 1, j)));
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") go(i - 1);
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") go(i + 1);
    else if (e.key === "PageDown") go(i - 7);
    else if (e.key === "PageUp") go(i + 7);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(frames.length - 1);
    else if (e.key === "Enter") router.push(`/archive/day/${frame.d}`);
    else return;
    e.preventDefault();
  };

  const selSlot = dayOfYear(frame.date) - 1;
  const ticks = useMemo(() => {
    const out: React.ReactNode[] = [];
    for (let s = 0; s < n; s++) {
      const fi = bySlot.get(s);
      const future = todaySlot !== null ? s > todaySlot : false;
      const monthStart = new Date(Date.UTC(year, 0, s + 1)).getUTCDate() === 1;
      const inner = monthStart ? R_IN - 16 : R_IN;
      const [x1, y1] = polar(inner, s + 0.5, n);
      const [x2, y2] = polar(fi !== undefined ? R_OUT : future ? R_IN + 12 : R_IN + 22, s + 0.5, n);
      const colour = fi !== undefined ? (frames[fi].c ?? "#a7afc2") : undefined;
      out.push(
        <line
          key={s}
          x1={x1} y1={y1} x2={x2} y2={y2}
          stroke={colour ?? (future ? "#243049" : "#3a4560")}
          strokeWidth={fi !== undefined ? 4.6 : 2}
          strokeLinecap="butt"
          className="dial-tick"
          style={{ animationDelay: `${Math.round((s / n) * 1400)}ms` }}
        />,
      );
    }
    return out;
  }, [bySlot, frames, n, todaySlot, year]);

  const [sx1, sy1] = polar(R_IN - 26, selSlot + 0.5, n);
  const [sx2, sy2] = polar(R_OUT + 26, selSlot + 0.5, n);
  const [dx, dy] = polar(R_OUT + 46, selSlot + 0.5, n);
  const [tx, ty] = todaySlot !== null ? polar(R_OUT + 46, todaySlot + 0.5, n) : [0, 0];

  return (
    <section aria-label="The year so far" className="relative overflow-hidden">
      <div className="mx-auto grid min-h-[100svh] max-w-[110rem] items-center gap-x-10 gap-y-6 px-5 pb-16 pt-24 sm:px-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:pt-16">
        {/* The dial */}
        <div className="relative mx-auto w-full max-w-[min(92vw,88svh)]">
          <svg
            ref={svgRef}
            viewBox="0 0 1000 1000"
            className="block w-full touch-none select-none outline-none"
            role="slider"
            tabIndex={0}
            aria-label="Day of the year. Move around the dial, or use the arrow keys; Enter opens the day."
            aria-valuemin={frames[0].d}
            aria-valuemax={latest.d}
            aria-valuenow={frame.d}
            aria-valuetext={`Day ${frame.d}, ${formatDate(frame.date)}`}
            onKeyDown={onKey}
            onPointerMove={(e) => (e.pointerType === "mouse" || e.buttons) && pickAt(e.clientX, e.clientY)}
            onPointerDown={(e) => {
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              pickAt(e.clientX, e.clientY);
            }}
            onClick={(e) => {
              const r = svgRef.current!.getBoundingClientRect();
              const x = ((e.clientX - r.left) / r.width) * 1000 - C;
              const y = ((e.clientY - r.top) / r.height) * 1000 - C;
              if (Math.hypot(x, y) < R_FACE && e.detail > 0) router.push(`/archive/day/${frame.d}`);
            }}
          >
            <defs>
              <clipPath id="aperture">
                <circle cx={C} cy={C} r={R_FACE} />
              </clipPath>
            </defs>
            <circle cx={C} cy={C} r={R_FACE + 1} fill="#141c2f" />
            {shown && (
              <image
                href={shown}
                x={C - R_FACE} y={C - R_FACE} width={R_FACE * 2} height={R_FACE * 2}
                clipPath="url(#aperture)"
                preserveAspectRatio="xMidYMid slice"
                style={{ cursor: "pointer" }}
              />
            )}
            <circle cx={C} cy={C} r={R_FACE} fill="none" stroke="#f2ece2" strokeOpacity="0.14" strokeWidth="1.5" />
            <g>{ticks}</g>
            {MONTHS.map((m, k) => {
              const s = dayOfYear(`${year}-${String(k + 1).padStart(2, "0")}-01`) - 1;
              const [mx, my] = polar(R_OUT + 52, s + (yearLength(year) / 12) / 2, n);
              return (
                <text key={m} x={mx} y={my} textAnchor="middle" dominantBaseline="central"
                  className="fill-dim font-numeral" style={{ fontSize: 22, letterSpacing: "0.12em" }}>
                  {m.toUpperCase()}
                </text>
              );
            })}
            {todaySlot !== null && todaySlot !== selSlot && (
              <circle cx={tx} cy={ty} r="6" fill="none" stroke="#ff8a2b" strokeWidth="2.5" />
            )}
            <line x1={sx1} y1={sy1} x2={sx2} y2={sy2} stroke="#ff8a2b" strokeWidth="5" className="imprint" />
            <circle cx={dx} cy={dy} r="7" fill="#ff8a2b" className="imprint" />
          </svg>
          <p className="pointer-events-none absolute inset-x-0 -bottom-2 text-center text-caption text-dim lg:hidden">
            Drag around the dial
          </p>
        </div>

        {/* The day */}
        <div className="relative">
          <p className="text-lede text-paper">
            {startLabel} <span className="text-dim">&ndash;</span> today
          </p>
          <p className="mt-1 text-silver">
            <span className="numeral text-[1.6rem] font-light text-edge">
              <TodayCount startDate={startDate} fallback={currentDay} />
            </span>{" "}
            days and counting
          </p>
          <p className="mt-12 text-caption tracking-wide text-silver">Day</p>
          <h1 className="sr-only">SAME.FACE.DAILY, day {frame.d}</h1>
          <p aria-hidden className="numeral -ml-[0.04em] text-[34vw] font-light leading-[0.8] text-paper sm:text-[12rem] lg:text-[clamp(10rem,17vw,19rem)]">
            {frame.d}
          </p>
          <Segments text={imprintText(frame.date)} className="imprint mt-6 block text-[2.4rem] sm:text-[3rem]" title={formatDate(frame.date)} />
          <p className="mt-6 text-silver">
            {formatDate(frame.date)}
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 text-body">
            <Link href={`/archive/day/${frame.d}`} className="rounded-full border border-edge/70 px-5 py-2 text-edge no-underline transition-colors hover:bg-edge hover:text-ground">
              Open day {frame.d}
            </Link>
            <Link href={`/compare?a=1&b=${frame.d}`} className="text-silver no-underline hover:text-paper">
              Compare with day 1
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
