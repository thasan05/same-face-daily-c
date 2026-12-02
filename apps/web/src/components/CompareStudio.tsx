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
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ dist: number; z: number } | null>(null);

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
  const spread = () => {
    const [p, q] = [...pointers.current.values()];
    return Math.hypot(p.x - q.x, p.y - q.y) || 1;
  };
  const onPointerDown = (e: React.PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      // two fingers: pinch to zoom both images together
      drag.current = null;
      pinch.current = { dist: spread(), z: view.z };
      for (const id of pointers.current.keys()) (e.currentTarget as HTMLElement).setPointerCapture?.(id);
      return;
    }
    if (view.z === 1) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pz = pinch.current;
    if (pz && pointers.current.size === 2) {
      const z = CLAMP((pz.z * spread()) / pz.dist, 1, 8);
      setView((v) => (z === 1 ? { z, x: 0, y: 0 } : { ...v, z }));
      return;
    }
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
  const endDrag = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    drag.current = null;
  };
  const onDoubleClick = () => setView((v) => (v.z > 1 ? { z: 1, x: 0, y: 0 } : { ...v, z: 2.5 }));

  const transform = `scale(${view.z}) translate(${view.x * 100}%, ${view.y * 100}%)`;
  const pane = (f: Frame, extra?: React.CSSProperties) => (
    <picture className="absolute inset-0" style={extra}>
      <source type="image/avif" srcSet={srcSet(f.hero, "avif")} sizes="50vw" />
      <img src={mediaUrl(f.hero.filter((x) => x.f === "jpeg").sort((p, q) => q.w - p.w)[0].k)}
        srcSet={srcSet(f.hero, "jpeg")} sizes="50vw" alt={`Day ${f.d}, ${formatDate(f.date)}`} draggable={false}
        className="h-full w-full select-none object-cover" style={{ transform, transformOrigin: "center" }} />
    </picture>
  );

  // Unzoomed, a finger still scrolls the page; zoomed, it moves the image.
  const surface = "relative aspect-square overflow-hidden rounded-xl bg-ground-raised " +
    (view.z > 1 ? "touch-none cursor-grab active:cursor-grabbing" : "touch-pan-y");
  const handlers = { onWheel, onPointerDown, onPointerMove, onPointerUp: endDrag, onPointerCancel: endDrag, onDoubleClick };

  return (
    <div className="px-5 sm:px-8">
      <div className="flex flex-wrap items-end gap-x-10 gap-y-5">
        <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
          <DayPicker key={`a${a}`} label="First day" value={a} days={days} onChange={setA} />
          <DayPicker key={`b${b}`} label="Second day" value={b} days={days} onChange={setB} />
        </div>
        <div className="flex flex-wrap items-center gap-3 text-caption">
          <div role="group" aria-label="Layout" className="flex rounded-full border border-rebate p-0.5">
            {(["side", "slider"] as const).map((m) => (
              <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}
                className={`h-10 rounded-full px-4 ${mode === m ? "bg-paper text-ground" : "text-silver hover:text-paper"}`}>
                {m === "side" ? "Side by side" : "Slider"}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Zoom" className="flex items-center rounded-full border border-rebate p-0.5">
            <button onClick={() => zoomBy(1 / 1.4)} aria-label="Zoom out" className="size-10 rounded-full text-lg hover:text-edge">−</button>
            <span className="numeral w-10 text-center text-lg">{view.z.toFixed(1)}×</span>
            <button onClick={() => zoomBy(1.4)} aria-label="Zoom in" className="size-10 rounded-full text-lg hover:text-edge">+</button>
            <button onClick={() => setView({ z: 1, x: 0, y: 0 })} className="h-10 rounded-full px-3 text-silver hover:text-paper">Reset</button>
          </div>
          <button
            onClick={async () => {
              const url = window.location.href;
              if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
                await navigator.share({ title: `Day ${a} and day ${b}`, url }).catch(() => {});
                return;
              }
              await navigator.clipboard.writeText(url);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }}
            className="h-10 rounded-full border border-rebate px-4 hover:border-edge hover:text-edge"
          >
            {copied ? "Link copied" : "Share this comparison"}
          </button>
        </div>
      </div>

      {mode === "side" ? (
        <div className="mt-6 grid gap-3 md:grid-cols-2">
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
              className="h-10 w-full accent-[var(--color-edge)]" />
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
        <span className="pointer-coarse:hidden">
          Zoom with the buttons, or with Ctrl and the scroll wheel (pinch on a trackpad). Drag to move around a zoomed image.
        </span>
        <span className="hidden pointer-coarse:inline">
          Pinch or double-tap a photograph to zoom both together; drag to move around once zoomed.
        </span>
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
        <input inputMode="numeric" pattern="[0-9]*" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && commit()}
          className="numeral mt-1 h-12 w-20 border-b border-rebate bg-transparent text-3xl text-paper outline-none focus:border-edge" />
      </label>
      <button aria-label={`${label}: previous day`} disabled={i <= 0} onClick={() => onChange(days[i - 1])}
        className="flex size-11 items-center justify-center rounded-full border border-rebate text-xl text-silver hover:text-paper disabled:text-dim">‹</button>
      <button aria-label={`${label}: next day`} disabled={i >= days.length - 1} onClick={() => onChange(days[i + 1])}
        className="flex size-11 items-center justify-center rounded-full border border-rebate text-xl text-silver hover:text-paper disabled:text-dim">›</button>
    </div>
  );
}
