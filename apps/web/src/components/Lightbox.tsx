"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

import { formatDate, mediaUrl, srcSet } from "@/lib/media";
import { swipeDirection } from "@/lib/swipe";
import type { Frame } from "@/lib/strip";

/** Full-screen viewer. ← → move between photographs, Esc closes. */
export function Lightbox({ frames, index, onIndex, onClose }: {
  frames: Frame[];
  index: number;
  onIndex: (i: number) => void;
  onClose: () => void;
}) {
  const f = frames[index];
  const closeRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    opener.current = document.activeElement;
    closeRef.current?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
      (opener.current as HTMLElement | null)?.focus?.();
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowLeft" && index > 0) onIndex(index - 1);
      else if (e.key === "ArrowRight" && index < frames.length - 1) onIndex(index + 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, frames.length, onIndex, onClose]);

  if (!f) return null;
  const modern = f.hero.some((a) => a.f === "avif") ? "avif" : "webp";
  const big = f.hero.filter((a) => a.f === "jpeg").sort((a, b) => b.w - a.w)[0];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Day ${f.d}, ${formatDate(f.date)}`}
      className="fixed inset-0 z-50 flex flex-col bg-ground/98 backdrop-blur-sm"
    >
      <div className="flex items-center justify-between gap-4 px-5 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-8 sm:py-4">
        <p className="flex flex-wrap items-baseline gap-x-4">
          <span className="numeral text-4xl">{f.d}</span>
          <span className="text-silver">{formatDate(f.date)}</span>
          {f.n > 1 && <span className="text-caption text-silver">photograph {f.seq} of {f.n}</span>}
        </p>
        <div className="flex items-center gap-2 text-caption">
          <Link href={`/archive/day/${f.d}`} className="hidden h-11 items-center rounded-full px-3 underline hover:text-edge sm:flex">Open day page</Link>
          <button ref={closeRef} onClick={onClose} className="flex h-11 items-center rounded-full border border-rebate px-4 hover:border-edge hover:text-edge">Close</button>
        </div>
      </div>
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center px-2 pb-4 sm:px-16"
        onTouchStart={(e) => (touch.current = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null)}
        onTouchEnd={(e) => {
          const dir = swipeDirection(touch.current, { x: e.changedTouches[0].clientX, y: e.changedTouches[0].clientY });
          touch.current = null;
          if (dir === -1 && index < frames.length - 1) onIndex(index + 1);
          if (dir === 1 && index > 0) onIndex(index - 1);
        }}
      >
        <picture key={f.id} className="flex h-full max-h-full items-center justify-center">
          <source type={`image/${modern}`} srcSet={srcSet(f.hero, modern)} sizes="90vh" />
          <img
            src={mediaUrl(big.k)}
            srcSet={srcSet(f.hero, "jpeg")}
            sizes="90vh"
            alt={`Self-portrait, day ${f.d}`}
            className="max-h-full max-w-full object-contain"
            style={f.lqip ? { backgroundImage: `url(${f.lqip})`, backgroundSize: "cover" } : undefined}
          />
        </picture>
        <button
          aria-label="Previous photograph"
          disabled={index === 0}
          onClick={() => onIndex(index - 1)}
          className="absolute inset-y-0 left-0 w-1/4 cursor-w-resize disabled:cursor-default"
        />
        <button
          aria-label="Next photograph"
          disabled={index === frames.length - 1}
          onClick={() => onIndex(index + 1)}
          className="absolute inset-y-0 right-0 w-1/4 cursor-e-resize disabled:cursor-default"
        />
      </div>
      {f.caption && <p className="px-5 pb-3 text-center text-caption text-silver sm:px-8 sm:pb-5">{f.caption}</p>}
      <Link
        href={`/archive/day/${f.d}`}
        className="mx-5 mb-[max(1rem,env(safe-area-inset-bottom))] flex h-12 items-center justify-center rounded-full border border-rebate text-caption no-underline sm:hidden"
      >
        Open day {f.d}
      </Link>
    </div>
  );
}
