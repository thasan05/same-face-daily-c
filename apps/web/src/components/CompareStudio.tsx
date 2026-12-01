"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { formatDate, mediaUrl, srcSet } from "@/lib/media";
import type { Frame } from "@/lib/strip";

type Mode = "side" | "slider";
type View = { z: number; x: number; y: number };
const CLAMP = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Two days side by side or overlaid with a slider. Zoom and pan are shared by both images.
 * The URL always describes the current comparison (?a=1&b=326&mode=slider&z=2&x=…&y=…&s=…).
 */
export function CompareStudio({ frames }: { frames: Frame[] }) {
  const params = useSearchParams();
  const days = useMemo(() => frames.map((f) => f.d), [frames]);
  const nearest = useCallback(
    (n: number) => days.reduce((best, d) => (Math.abs(d - n) < Math.abs(best - n) ? d : best), days[0]),
    [days],
  );
  const [a, setA] = useState(() => nearest(Number(params.get("a")) || days[0]));
  const [b, setB] = useState(() => nearest(Number(params.get("b")) || days.at(-1)!));
  const [mode, setMode] = useState<Mode>(params.get("mode") === "slider" ? "slider" : "side");
  const [view, setView] = useState<View>({
    z: CLAMP(Number(params.get("z")) || 1, 1, 8),
    x: Number(params.get("x")) || 0,
    y: Number(params.get("y")) || 0,
  });
  const [split, setSplit] = useState(CLAMP(Number(params.get("s")) || 50, 0, 100));
  const [copied, setCopied] = useState(false);
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);

  const fa = frames.find((f) => f.d === a)!;
  const fb = frames.find((f) => f.d === b)!;

  useEffect(() => {
    const q = new URLSearchParams({ a: String(a), b: String(b), mode });
    if (view.z !== 1) q.set("z", view.z.toFixed(2));
    if (view.x || view.y) { q.set("x", view.x.toFixed(3)); q.set("y", view.y.toFixed(3)); }
    if (mode === "slider" && split !== 50) q.set("s", String(Math.round(split)));
    window.history.replaceState(null, "", `?${q}`);
  }, [a, b, mode, view, split]);

  const zoomBy = (factor: number) => setView((v) => {
    const z = CLAMP(v.z * factor, 1, 8);
    return z === 1 ? { z, x: 0, y: 0 } : { ...v, z };
  });

  const onWheel = (e: React.WheelEvent) => {
    if (!e.ctrlKey && !e.altKey && Math.abs(e.deltaY) < 1) return;
    zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15);
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (view.z === 1) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const lim = (view.z - 1) / (2 * view.z);
    setView((v) => ({
      ...v,
      x: CLAMP(d.vx + (e.clientX - d.x) / rect.width / v.z, -lim, lim),
      y: CLAMP(d.vy + (e.clientY - d.y) / rect.height / v.z, -lim, lim),
    }));
  };
  const endDrag = () => { drag.current = null; };

  const transform = `scale(${view.z}) translate(${view.x * 100}%, ${view.y * 100}%)`;
  const pane = (f: Frame, extra?: React.CSSProperties) => (
    <picture className="absolute inset-0" style={extra}>
      <source type="image/avif" srcSet={srcSet(f.hero, "avif")} sizes="50vw" />
      <img src={mediaUrl(f.hero.filter((x) => x.f === "jpeg").sort((p, q) => q.w - p.w)[0].k)}
        srcSet={srcSet(f.hero, "jpeg")} sizes="50vw" alt={`Day ${f.d}, ${formatDate(f.date)}`} draggable={false}
        className="h-full w-full select-none object-cover" style={{ transform, transformOrigin: "center" }} />
    </picture>
  );

  const surface = "relative aspect-square overflow-hidden bg-ground-raised touch-none " +
    (view.z > 1 ? "cursor-grab active:cursor-grabbing" : "");
  const handlers = { onWheel, onPointerDown, onPointerMove, onPointerUp: endDrag, onPointerCancel: endDrag };

  return (
    <div className="px-5 sm:px-8">
      <div className="flex flex-wrap items-end gap-x-10 gap-y-4">
        <DayPicker key={`a${a}`} label="First day" value={a} days={days} onChange={setA} />
        <DayPicker key={`b${b}`} label="Second day" value={b} days={days} onChange={setB} />
        <div role="group" aria-label="Layout" className="flex gap-4 pb-1 text-caption">
          <button aria-pressed={mode === "side"} onClick={() => setMode("side")}
            className={mode === "side" ? "underline" : "text-silver hover:text-paper"}>Side by side</button>
          <button aria-pressed={mode === "slider"} onClick={() => setMode("slider")}
            className={mode === "slider" ? "underline" : "text-silver hover:text-paper"}>Slider</button>
        </div>
        <div role="group" aria-label="Zoom" className="flex items-baseline gap-3 pb-1 text-caption">
          <button onClick={() => zoomBy(1 / 1.4)} aria-label="Zoom out" className="px-1 text-lg">−</button>
          <span className="numeral w-10 text-center text-lg">{view.z.toFixed(1)}×</span>
          <button onClick={() => zoomBy(1.4)} aria-label="Zoom in" className="px-1 text-lg">+</button>
          <button onClick={() => setView({ z: 1, x: 0, y: 0 })} className="text-silver underline hover:text-paper">Reset</button>
        </div>
        <button
          onClick={async () => { await navigator.clipboard.writeText(window.location.href); setCopied(true); setTimeout(() => setCopied(false), 2000); }}
          className="pb-1 text-caption underline hover:text-edge"
        >
          {copied ? "Link copied" : "Copy link to this comparison"}
        </button>
      </div>

      {mode === "side" ? (
        <div className="mt-6 grid gap-2 md:grid-cols-2">
          {[fa, fb].map((f) => (
            <figure key={f.d}>
              <div className={surface} {...handlers}>{pane(f)}</div>
              <figcaption className="mt-2 flex items-baseline gap-3">
                <span className="numeral text-3xl">{f.d}</span>
                <span className="text-caption text-silver">{formatDate(f.date)}</span>
              </figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <figure className="mx-auto mt-6 max-w-[min(100%,80svh)]">
          <div className={surface} {...handlers}>
            {pane(fb)}
            {pane(fa, { clipPath: `inset(0 ${100 - split}% 0 0)` })}
            <div aria-hidden className="pointer-events-none absolute inset-y-0 w-px bg-edge" style={{ left: `${split}%` }} />
          </div>
          <label className="mt-3 block text-caption text-silver">
            <span className="sr-only">Slider position</span>
            <input type="range" min={0} max={100} step={0.5} value={split} onChange={(e) => setSplit(Number(e.target.value))}
              className="w-full accent-[var(--color-edge)]" />
          </label>
          <figcaption className="mt-1 flex justify-between">
            <span className="flex items-baseline gap-3"><span className="numeral text-3xl">{fa.d}</span>
              <span className="text-caption text-silver">{formatDate(fa.date)}</span></span>
            <span className="flex items-baseline gap-3"><span className="text-caption text-silver">{formatDate(fb.date)}</span>
              <span className="numeral text-3xl">{fb.d}</span></span>
          </figcaption>
        </figure>
      )}
      <p className="mt-4 text-caption text-dim">
        Zoom with the buttons, or with Ctrl and the scroll wheel (pinch on a trackpad). Drag to move around a zoomed image.
      </p>
    </div>
  );
}

function DayPicker({ label, value, days, onChange }: { label: string; value: number; days: number[]; onChange: (d: number) => void }) {
  const i = days.indexOf(value);
  const [text, setText] = useState(String(value));
  const commit = () => {
    const n = Number(text);
    if (!Number.isFinite(n) || n < 1) return setText(String(value));
    onChange(days.reduce((best, d) => (Math.abs(d - n) < Math.abs(best - n) ? d : best), days[0]));
  };
  return (
    <div className="flex items-end gap-2">
      <label className="flex flex-col text-caption text-silver">
        {label}
        <input inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
          className="numeral mt-1 w-20 border-b border-rebate bg-transparent text-3xl text-paper outline-none focus:border-edge" />
      </label>
      <button aria-label={`${label}: previous day`} disabled={i <= 0} onClick={() => onChange(days[i - 1])}
        className="pb-1 text-silver hover:text-paper disabled:text-dim">‹</button>
      <button aria-label={`${label}: next day`} disabled={i >= days.length - 1} onClick={() => onChange(days[i + 1])}
        className="pb-1 text-silver hover:text-paper disabled:text-dim">›</button>
    </div>
  );
}
