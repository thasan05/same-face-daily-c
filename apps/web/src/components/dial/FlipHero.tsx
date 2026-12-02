"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { formatDate, mediaUrl } from "@/lib/media";
import type { Frame } from "@/lib/strip";

import { RunCounter } from "./RunCounter";
import { imprintText, Segments } from "./Segments";
import { dayOfYear, MonthLabels, StripBars, stripViewBox, yearLength } from "./YearStrip";

/**
 * The home page: the face, aligned so the eyes never move, played through the year like a
 * flipbook. On arrival it runs from day 1 to the latest day once; the strip of days underneath
 * scrubs to any day by pointer, finger or arrow keys.
 */

const faceKey = (f: Frame, size: "384" | "768") => f.face?.[size] ?? null;
const smallUrl = (f: Frame) => mediaUrl(faceKey(f, "384") ?? f.t);

type Props = { frames: Frame[]; currentDay: number; startDate: string };

export function FlipHero({ frames: all, currentDay, startDate }: Props) {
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
  const documented = useMemo(() => new Set(bySlot.keys()), [bySlot]);
  const [i, setI] = useState(frames.length - 1);
  const [shown, setShown] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const stripRef = useRef<HTMLDivElement>(null);
  const loaded = useRef(new Set<string>());
  const timer = useRef<number | null>(null);
  const frame = frames[i];

  const startYear = Number(startDate.slice(0, 4));
  const todaySlot = startYear === year ? currentDay - 1 : null;

  const stop = useCallback(() => {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    setPlaying(false);
  }, []);

  /** Step through `order` (indices into frames) at `ms` per frame. */
  const play = useCallback(
    (order: number[], ms: number) => {
      if (timer.current !== null) window.clearInterval(timer.current);
      let k = 0;
      setPlaying(true);
      timer.current = window.setInterval(() => {
        setI(order[k]);
        k += 1;
        if (k >= order.length) {
          window.clearInterval(timer.current!);
          timer.current = null;
          setPlaying(false);
        }
      }, ms);
    },
    [],
  );

  // Show the face: the small aligned crop while moving, the large one once it rests. Keep the
  // previous face until the next has loaded, so playing and scrubbing never flash empty.
  useEffect(() => {
    const small = smallUrl(frame);
    const big = mediaUrl(faceKey(frame, "768") ?? frame.hero.find((a) => a.f === "jpeg" && a.w >= 640)?.k ?? frame.t);
    let cancelled = false;
    const show = (url: string) => {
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

  // On arrival: load a sample of the year, then flip through it once from day 1 to today.
  // Skipped for visitors who prefer less motion, and abandoned if the visitor starts scrubbing.
  useEffect(() => {
    if (frames.length < 8 || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const count = Math.min(frames.length, 56);
    const order = Array.from({ length: count }, (_, k) => Math.round((k / (count - 1)) * (frames.length - 1)));
    let left = order.length;
    let started = false;
    const begin = () => {
      if (started || timer.current !== null) return;
      started = true;
      play(order, 45);
    };
    const giveUp = window.setTimeout(() => (started = true), 4000);
    for (const k of order) {
      const url = smallUrl(frames[k]);
      const img = new Image();
      img.onload = img.onerror = () => {
        loaded.current.add(url);
        if (--left === 0) begin();
      };
      img.src = url;
    }
    return () => {
      started = true;
      clearTimeout(giveUp);
      if (timer.current !== null) window.clearInterval(timer.current);
      timer.current = null;
    };
  }, [frames, play]);

  // Then, when the page is idle, fetch every small face so scrubbing is instant.
  useEffect(() => {
    let k = frames.length - 1;
    let handle = 0;
    const ric = typeof window.requestIdleCallback === "function";
    const idle = (cb: () => void): number => (ric ? window.requestIdleCallback(cb, { timeout: 1500 }) : window.setTimeout(cb, 200));
    const step = () => {
      for (let b = 0; b < 6 && k >= 0; b++, k--) {
        const url = smallUrl(frames[k]);
        if (loaded.current.has(url)) continue;
        const img = new Image();
        img.onload = () => loaded.current.add(url);
        img.src = url;
      }
      if (k >= 0) handle = idle(step);
    };
    const start = window.setTimeout(() => (handle = idle(step)), 3500);
    return () => {
      clearTimeout(start);
      if (ric) window.cancelIdleCallback(handle);
      else clearTimeout(handle);
    };
  }, [frames]);

  const pickAt = useCallback(
    (clientX: number) => {
      const el = stripRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const slot = Math.max(0, Math.min(n - 1, Math.floor(((clientX - r.left) / r.width) * n)));
      for (let d = 0; d < n; d++) {
        for (const s of [slot - d, slot + d]) {
          if (bySlot.has(s)) return setI(bySlot.get(s)!);
        }
      }
    },
    [bySlot, n],
  );

  const onKey = (e: React.KeyboardEvent) => {
    const go = (j: number) => {
      stop();
      setI(Math.max(0, Math.min(frames.length - 1, j)));
    };
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") go(i - 1);
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") go(i + 1);
    else if (e.key === "PageDown") go(i - 7);
    else if (e.key === "PageUp") go(i + 7);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(frames.length - 1);
    else if (e.key === "Enter") router.push(`/archive/day/${frame.d}`);
    else if (e.key === " ") (playing ? stop() : play(frames.map((_, k) => k), 70));
    else return;
    e.preventDefault();
  };

  const selSlot = dayOfYear(frame.date) - 1;

  return (
    <section aria-label="The year so far" className="relative">
      <div className="mx-auto grid min-h-[100svh] max-w-[110rem] items-center gap-x-14 gap-y-10 px-5 pb-12 pt-24 sm:px-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:pt-24">
        {/* The face, and the year beneath it */}
        <div className="mx-auto w-full max-w-[min(100%,62svh)]">
          <button
            type="button"
            onClick={() => router.push(`/archive/day/${frame.d}`)}
            aria-label={`Open day ${frame.d}`}
            className="group relative block aspect-square w-full overflow-hidden rounded-[1.75rem] bg-ground-raised"
          >
            {shown && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shown} alt="" draggable={false} className="h-full w-full scale-[1.08] select-none object-cover" />
            )}
            <span className="pointer-events-none absolute inset-0 rounded-[1.75rem] ring-1 ring-inset ring-paper/10" />
            <Segments
              text={imprintText(frame.date)}
              className="imprint pointer-events-none absolute bottom-[5%] right-[6%] text-[clamp(1.1rem,2.4vw,1.9rem)]"
            />
          </button>

          <div className="mt-6">
            <div
              ref={stripRef}
              role="slider"
              tabIndex={0}
              aria-label="Day of the year. Drag along the strip or use the arrow keys; Enter opens the day, Space plays the year."
              aria-valuemin={frames[0].d}
              aria-valuemax={latest.d}
              aria-valuenow={frame.d}
              aria-valuetext={`Day ${frame.d}, ${formatDate(frame.date)}`}
              aria-busy={playing}
              onKeyDown={onKey}
              onPointerMove={(e) => {
                if (e.pointerType === "mouse" || e.buttons) {
                  stop();
                  pickAt(e.clientX);
                }
              }}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                stop();
                pickAt(e.clientX);
              }}
              className="cursor-ew-resize touch-none select-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-edge/60"
            >
              <svg viewBox={stripViewBox(year)} preserveAspectRatio="none" className="block h-14 w-full" aria-hidden>
                <StripBars year={year} documented={documented} mark={selSlot} today={todaySlot} />
              </svg>
            </div>
            <MonthLabels year={year} />
            <button
              type="button"
              onClick={() => (playing ? stop() : play(frames.map((_, k) => k), 70))}
              className="mt-3 flex min-h-11 items-center gap-3 text-caption text-silver hover:text-paper"
            >
              <span aria-hidden className="flex size-9 items-center justify-center rounded-full border border-rebate">
                {playing ? (
                  <svg viewBox="0 0 10 10" className="size-2.5" fill="currentColor"><rect x="1.5" y="1" width="2.4" height="8" /><rect x="6.1" y="1" width="2.4" height="8" /></svg>
                ) : (
                  <svg viewBox="0 0 10 10" className="ml-0.5 size-2.5" fill="currentColor"><path d="M2 1l7 4-7 4z" /></svg>
                )}
              </span>
              {playing ? "Pause" : "Play the whole year"}
              <span className="text-dim md:hidden">or drag along the days</span>
            </button>
          </div>
        </div>

        {/* The day */}
        <div className="relative">
          <RunCounter startDate={startDate} fallback={currentDay} />
          <p className="mt-10 text-caption tracking-wide text-silver lg:mt-12">Day</p>
          <h1 className="sr-only">SAME.FACE.DAILY, day {frame.d}</h1>
          <p aria-hidden className="numeral -ml-[0.04em] text-[30vw] font-light leading-[0.8] text-paper sm:text-[12rem] lg:text-[clamp(10rem,17vw,19rem)]">
            {frame.d}
          </p>
          <p className="mt-6 text-silver">{formatDate(frame.date)}</p>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 text-body">
            <Link href={`/archive/day/${frame.d}`} className="flex min-h-12 items-center rounded-full border border-edge/70 px-6 text-edge no-underline transition-colors hover:bg-edge hover:text-ground">
              Open day {frame.d}
            </Link>
            <Link href={`/compare?a=1&b=${frame.d}`} className="flex min-h-12 items-center text-silver no-underline hover:text-paper">
              Compare with day 1
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
