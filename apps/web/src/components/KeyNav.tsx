"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

import { swipeDirection } from "@/lib/swipe";

/**
 * ← and → move to the previous/next day (ignored while typing in a field). On touch screens a
 * swipe across anything marked data-swipe does the same: swipe left for the next day.
 */
export function KeyNav({ prev, next }: { prev: string | null; next: string | null }) {
  const router = useRouter();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest("input, textarea, select, [contenteditable=true]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowLeft" && prev) router.push(prev);
      if (e.key === "ArrowRight" && next) router.push(next);
    };
    let start: { x: number; y: number } | null = null;
    const onStart = (e: TouchEvent) => {
      const inside = (e.target as HTMLElement).closest("[data-swipe]");
      start = inside && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
    };
    const onEnd = (e: TouchEvent) => {
      const t = e.changedTouches[0];
      const dir = swipeDirection(start, { x: t.clientX, y: t.clientY });
      start = null;
      if (dir === -1 && next) router.push(next);
      if (dir === 1 && prev) router.push(prev);
    };
    if (next) router.prefetch(next);
    if (prev) router.prefetch(prev);
    window.addEventListener("keydown", onKey);
    window.addEventListener("touchstart", onStart, { passive: true });
    window.addEventListener("touchend", onEnd, { passive: true });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchend", onEnd);
    };
  }, [prev, next, router]);
  return null;
}
