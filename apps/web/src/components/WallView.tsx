"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { formatDate, mediaUrl } from "@/lib/media";
import type { Frame } from "@/lib/strip";

const CONTROL = "pointer-events-auto h-11 min-w-11 rounded-full border border-rebate bg-ground/90 px-4 text-caption backdrop-blur hover:border-silver";
const MIN = 1;
const MAX = 14;

/** The whole collection as one zoomable mosaic. Scroll or pinch to zoom, drag to move, click a face to open it. */
export function WallView({ frames }: { frames: Frame[] }) {
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const [z, setZ] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number; moved: boolean } | null>(null);
  const pinch = useRef<Map<number, { x: number; y: number }>>(new Map());
  const [boxSize, setBoxSize] = useState({ w: 1600, h: 1000 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBoxSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // Choose columns so the whole collection fits the viewport at zoom 1.
  const cols = useMemo(
    () => Math.max(4, Math.ceil(Math.sqrt((frames.length * boxSize.w) / Math.max(1, boxSize.h)))),
    [frames.length, boxSize],
  );
  const rows = Math.ceil(frames.length / cols);
  const gridWidth = Math.min(boxSize.w, (boxSize.h * cols) / rows);

  const zoomAt = useCallback((factor: number, cx?: number, cy?: number) => {
    const el = box.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const ox = (cx ?? r.left + r.width / 2) - r.left;
    const oy = (cy ?? r.top + r.height / 2) - r.top;
    setZ((oldZ) => {
      const nz = Math.min(MAX, Math.max(MIN, oldZ * factor));
      setPos((p) => (nz === 1 ? { x: 0, y: 0 } : { x: ox - ((ox - p.x) * nz) / oldZ, y: oy - ((oy - p.y) * nz) / oldZ }));
      return nz;
    });
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  const onKey = (e: React.KeyboardEvent) => {
    const step = 80;
    if (e.key === "+" || e.key === "=") zoomAt(1.3);
    else if (e.key === "-") zoomAt(1 / 1.3);
    else if (e.key === "0") { setZ(1); setPos({ x: 0, y: 0 }); }
    else if (e.key === "ArrowLeft") setPos((p) => ({ ...p, x: p.x + step }));
    else if (e.key === "ArrowRight") setPos((p) => ({ ...p, x: p.x - step }));
    else if (e.key === "ArrowUp") setPos((p) => ({ ...p, y: p.y + step }));
    else if (e.key === "ArrowDown") setPos((p) => ({ ...p, y: p.y - step }));
    else return;
    e.preventDefault();
  };

  return (
    <div className="relative">
      <div
        ref={box}
        tabIndex={0}
        role="application"
        aria-label="Portrait wall. Plus and minus zoom, arrow keys move, 0 resets."
        onKeyDown={onKey}
        onPointerDown={(e) => {
          pinch.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y, moved: false };
        }}
        onPointerMove={(e) => {
          const pts = pinch.current;
          if (pts.size === 2 && pts.has(e.pointerId)) {
            const [p1, p2] = [...pts.values()];
            const before = Math.hypot(p1.x - p2.x, p1.y - p2.y);
            pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
            const [q1, q2] = [...pts.values()];
            const after = Math.hypot(q1.x - q2.x, q1.y - q2.y);
            if (before > 0) zoomAt(after / before, (q1.x + q2.x) / 2, (q1.y + q2.y) / 2);
            return;
          }
          const d = drag.current;
          if (!d) return;
          const dx = e.clientX - d.x, dy = e.clientY - d.y;
          if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
          if (d.moved) setPos({ x: d.px + dx, y: d.py + dy });
        }}
        onPointerUp={(e) => {
          pinch.current.delete(e.pointerId);
          const d = drag.current;
          drag.current = null;
          if (d && !d.moved) {
            const t = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>("[data-day]");
            if (t) router.push(`/archive/day/${t.dataset.day}`);
          }
        }}
        onPointerCancel={(e) => { pinch.current.delete(e.pointerId); drag.current = null; }}
        className="relative h-[calc(100svh-4.5rem)] cursor-grab touch-none overflow-hidden bg-ground active:cursor-grabbing"
      >
        <div
          className="grid origin-top-left gap-px will-change-transform"
          style={{ width: gridWidth, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, transform: `translate(${pos.x}px, ${pos.y}px) scale(${z})` }}
        >
          {frames.map((f) => (
            <img key={f.id} data-day={f.d} src={mediaUrl(f.t)} alt={`Day ${f.d}, ${formatDate(f.date)}`}
              title={`Day ${f.d}, ${formatDate(f.date)}`} loading="lazy" draggable={false}
              className="aspect-square w-full select-none object-cover" />
          ))}
        </div>
      </div>
      <div className="pointer-events-none absolute bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 flex gap-2">
        <button aria-label="Zoom out" onClick={() => zoomAt(1 / 1.4)} className={CONTROL}>−</button>
        <button aria-label="Zoom in" onClick={() => zoomAt(1.4)} className={CONTROL}>+</button>
        <button aria-label="Show everything" onClick={() => { setZ(1); setPos({ x: 0, y: 0 }); }} className={CONTROL}>Fit</button>
      </div>
    </div>
  );
}
