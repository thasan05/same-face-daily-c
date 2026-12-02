"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { formatDate, mediaUrl, srcSet } from "@/lib/media";
import { swipeDirection } from "@/lib/swipe";
import type { Frame } from "@/lib/strip";
import type { RollingItem } from "@/lib/types";

const WINDOWS = [0, 7, 30, 60, 90] as const;
type Win = (typeof WINDOWS)[number];

/**
 * Original photograph or N-day rolling average for any day. Averages are computed from the
 * aligned originals and are always labelled as composites.
 */
export function EvolutionView({ frames, rolling }: { frames: Frame[]; rolling: Record<string, RollingItem[]> }) {
  const [win, setWin] = useState<Win>(30);
  const [i, setI] = useState(frames.length - 1);
  const [playing, setPlaying] = useState(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const maps = useMemo(() => {
    const m: Record<string, Map<number, RollingItem>> = {};
    for (const [w, items] of Object.entries(rolling)) m[w] = new Map(items.map((it) => [it.day, it]));
    return m;
  }, [rolling]);
  const f = frames[i];
  const avg = win ? maps[String(win)]?.get(f.d) : undefined;

  useEffect(() => {
    if (!playing) return;
    timer.current = setInterval(() => {
      setI((x) => {
        if (x >= frames.length - 1) {
          setPlaying(false);
          return x;
        }
        return x + 1;
      });
    }, 140);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [playing, frames.length]);

  // Preload the next few averages while playing or scrubbing.
  useEffect(() => {
    if (!win) return;
    for (let k = 1; k <= 3; k++) {
      const next = frames[i + k] && maps[String(win)]?.get(frames[i + k].d);
      if (next) { const im = new Image(); im.src = mediaUrl(next.k); }
    }
  }, [i, win, frames, maps]);

  return (
    <div className="grid gap-8 px-5 sm:px-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <figure>
        <div
          className="relative mx-auto aspect-square max-h-[80svh] overflow-hidden rounded-full bg-ground-raised ring-1 ring-rebate"
          onTouchStart={(e) => (touch.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null)}
          onTouchEnd={(e) => {
            const dir = swipeDirection(touch.current, { x: e.changedTouches[0].clientX, y: e.changedTouches[0].clientY });
            touch.current = null;
            if (dir) { setPlaying(false); setI(Math.max(0, Math.min(frames.length - 1, i - dir))); }
          }}
        >
          {(win === 0 || !avg) && f.face?.["768"] ? (
            <img key={f.face["768"]} src={mediaUrl(f.face["768"])} alt={`Original photograph, day ${f.d}, aligned`}
              className="h-full w-full object-cover" />
          ) : win === 0 || !avg ? (
            <picture key={f.id}>
              <source type="image/avif" srcSet={srcSet(f.hero, "avif")} sizes="(min-width: 1024px) 60vw, 100vw" />
              <img src={mediaUrl(f.hero.filter((a) => a.f === "jpeg").sort((a, b) => b.w - a.w)[0].k)}
                srcSet={srcSet(f.hero, "jpeg")} sizes="(min-width: 1024px) 60vw, 100vw"
                alt={`Original photograph, day ${f.d}`} className="h-full w-full object-cover" />
            </picture>
          ) : (
            <img key={avg.k} src={mediaUrl(avg.k)} alt={`Average of ${avg.count} photographs, days ${avg.from_day} to ${avg.day}`}
              className="h-full w-full object-cover" />
          )}
        </div>
        <figcaption className="mt-3 flex flex-wrap items-baseline gap-x-5 gap-y-1">
          <span className="numeral text-4xl">{f.d}</span>
          <span className="text-silver">{formatDate(f.date)}</span>
          {win !== 0 && avg ? (
            <span className="text-caption">
              <span className="mr-2 border border-edge px-1.5 py-0.5 text-edge">Composite</span>
              average of {avg.count} photographs, days {avg.from_day}–{avg.day}
            </span>
          ) : win !== 0 ? (
            <span className="text-caption text-silver">No average available for this day yet.</span>
          ) : (
            <span className="text-caption text-silver">Original photograph</span>
          )}
        </figcaption>
      </figure>

      <div className="space-y-8">
        <fieldset>
          <legend className="text-caption text-silver">Show</legend>
          <div className="mt-3 flex flex-wrap gap-2">
            {WINDOWS.map((w) => (
              <label
                key={w}
                className="relative flex h-11 cursor-pointer items-center gap-2 rounded-full border border-rebate px-4 has-[:checked]:border-edge has-[:checked]:text-edge has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-edge"
              >
                <input type="radio" name="win" checked={win === w} onChange={() => setWin(w)} className="absolute inset-0 m-0 cursor-pointer appearance-none rounded-full opacity-0" />
                <span>{w === 0 ? "Original" : `${w}-day average`}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor="day-range" className="text-caption text-silver">Day</label>
          <input id="day-range" type="range" min={0} max={frames.length - 1} value={i}
            onChange={(e) => { setPlaying(false); setI(Number(e.target.value)); }}
            className="mt-2 h-10 w-full accent-[var(--color-edge)]" aria-valuetext={`Day ${f.d}`} />
          <div className="mt-1 flex justify-between text-caption text-dim">
            <span>Day {frames[0].d}</span><span>Day {frames.at(-1)!.d}</span>
          </div>
          <div className="mt-4 flex flex-wrap gap-2 text-caption">
            <button onClick={() => { if (i >= frames.length - 1) setI(0); setPlaying((p) => !p); }}
              className="h-11 rounded-full border border-edge/70 px-5 text-edge hover:bg-edge hover:text-ground">
              {playing ? "Pause" : "Play through the days"}
            </button>
            <button onClick={() => setI(Math.max(0, i - 1))} className="h-11 rounded-full border border-rebate px-4 text-silver hover:text-paper" aria-label="Previous day">‹ Previous</button>
            <button onClick={() => setI(Math.min(frames.length - 1, i + 1))} className="h-11 rounded-full border border-rebate px-4 text-silver hover:text-paper" aria-label="Next day">Next ›</button>
          </div>
        </div>
        <p className="text-caption text-silver">
          An N-day average blends every photograph from the N days up to the chosen day. Faces are aligned by the eyes,
          nose and mouth using rotation, scale and position only, so no face is reshaped. Photographs that could not be
          aligned this way are left out of averages.
        </p>
      </div>
    </div>
  );
}
