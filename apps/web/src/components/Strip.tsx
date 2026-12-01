"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { formatDate, mediaUrl, srcSet } from "@/lib/media";
import type { Frame } from "@/lib/strip";

/**
 * The home page's signature element: the full portrait above a filmstrip of every day.
 * Moving along the strip (pointer, touch drag, scroll or arrow keys) moves the portrait
 * and the day number through time. Clicking a frame opens that day.
 */
export function StripHero({ frames, currentDay }: { frames: Frame[]; currentDay: number }) {
  const router = useRouter();
  const [index, setIndex] = useState(frames.length - 1);
  const stripRef = useRef<HTMLDivElement>(null);
  const frame = frames[index];
  const latest = frames.at(-1);

  // Keep the selected frame visible by scrolling the strip itself (never the page), and only
  // when it is out of view, so frames do not slide under the pointer while scrubbing.
  useEffect(() => {
    const strip = stripRef.current;
    const el = strip?.querySelector<HTMLElement>(`[data-i="${index}"]`);
    if (!strip || !el) return;
    const left = el.offsetLeft - strip.offsetLeft;
    if (left < strip.scrollLeft) strip.scrollLeft = left - 24;
    else if (left + el.offsetWidth > strip.scrollLeft + strip.clientWidth) {
      strip.scrollLeft = left + el.offsetWidth - strip.clientWidth + 24;
    }
  }, [index]);

  // Start at the newest frame (right end of the strip).
  useEffect(() => {
    const el = stripRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);

  // Warm the cache for neighbours so scrubbing feels immediate.
  useEffect(() => {
    for (const j of [index - 1, index + 1]) {
      const f = frames[j];
      const a = f?.hero.find((x) => x.f === "jpeg" && x.w >= 1080) ?? f?.hero[0];
      if (a) {
        const img = new Image();
        img.src = mediaUrl(a.k);
      }
    }
  }, [index, frames]);

  const onKey = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "ArrowLeft") setIndex((i) => Math.max(0, i - 1));
      else if (e.key === "ArrowRight") setIndex((i) => Math.min(frames.length - 1, i + 1));
      else if (e.key === "Home") setIndex(0);
      else if (e.key === "End") setIndex(frames.length - 1);
      else if (e.key === "Enter") router.push(`/archive/day/${frames[index].d}`);
      else return;
      e.preventDefault();
    },
    [frames, index, router],
  );

  const modern = useMemo(() => (frame?.hero.some((a) => a.f === "avif") ? "avif" : "webp"), [frame]);
  if (!frame || !latest) return null;
  const behind = currentDay - latest.d;

  return (
    <section aria-label="Latest photographs" className="relative flex min-h-[100svh] flex-col">
      <div className="relative grid flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_auto]">
        {/* Portrait: as tall as the viewport allows */}
        <div className="relative order-1 lg:order-2 lg:h-[calc(100svh-7.5rem)] lg:pt-16">
          <picture key={frame.id} className="block h-full">
            <source type={`image/${modern}`} srcSet={srcSet(frame.hero, modern)} sizes="(min-width: 1024px) 70vh, 100vw" />
            <img
              src={mediaUrl((frame.hero.find((a) => a.f === "jpeg" && a.w >= 1080) ?? frame.hero[0]).k)}
              srcSet={srcSet(frame.hero, "jpeg")}
              sizes="(min-width: 1024px) 70vh, 100vw"
              alt={`Self-portrait, day ${frame.d}, ${formatDate(frame.date)}`}
              width={frame.w}
              height={frame.h}
              fetchPriority="high"
              className="aspect-square h-auto w-full object-cover lg:h-full lg:w-auto"
              style={frame.lqip ? { backgroundImage: `url(${frame.lqip})`, backgroundSize: "cover" } : undefined}
            />
          </picture>
        </div>

        {/* The day number, set as large as the portrait beside it */}
        <div className="order-2 flex flex-col justify-end px-5 pb-6 pt-6 sm:px-8 lg:order-1 lg:pb-10">
          <p aria-live="polite" className="sr-only">
            Day {frame.d}, {formatDate(frame.date)}
          </p>
          <div aria-hidden className="numeral select-none text-[34vw] font-light text-paper lg:text-[min(30vw,62vh)]">
            {frame.d}
          </div>
          <div className="mt-5 flex flex-wrap items-baseline gap-x-6 gap-y-1">
            <p className="text-lede">{formatDate(frame.date)}</p>
            {frame.n > 1 && <p className="text-caption text-silver">{frame.n} photographs that day</p>}
            <Link href={`/archive/day/${frame.d}`} className="text-caption text-silver underline hover:text-paper">
              Open day {frame.d}
            </Link>
          </div>
          {index === frames.length - 1 && behind > 0 && (
            <p className="mt-4 max-w-md text-caption text-silver">
              Today is <span className="text-edge">day {currentDay}</span>. The archive is filled from monthly
              Instagram exports, so the newest days arrive with the next export.
            </p>
          )}
        </div>
      </div>

      {/* The strip */}
      <div className="border-t border-rebate bg-ground">
        <div
          ref={stripRef}
          role="listbox"
          aria-label="Every day of the project. Use the arrow keys to move through time."
          aria-activedescendant={`strip-${index}`}
          tabIndex={0}
          onKeyDown={onKey}
          className="scrollbar-none flex h-[7.5rem] snap-x items-end gap-px overflow-x-auto px-5 pb-3 pt-2 sm:px-8"
        >
          {frames.map((f, i) => {
            const selected = i === index;
            const showNumber = f.d % 10 === 0 || selected || i === 0 || i === frames.length - 1;
            return (
              <button
                key={f.id}
                id={`strip-${i}`}
                data-i={i}
                role="option"
                aria-selected={selected}
                aria-label={`Day ${f.d}, ${formatDate(f.date)}`}
                tabIndex={-1}
                onPointerEnter={(e) => e.pointerType === "mouse" && setIndex(i)}
                onFocus={() => setIndex(i)}
                onClick={() => (selected ? router.push(`/archive/day/${f.d}`) : setIndex(i))}
                className="group relative shrink-0 snap-start cursor-pointer"
              >
                <span
                  className={`numeral absolute -top-0.5 left-0 text-[0.8rem] ${selected ? "text-edge" : "text-dim"} ${showNumber ? "" : "invisible"}`}
                >
                  {f.d}
                </span>
                <img
                  src={mediaUrl(f.t)}
                  alt=""
                  loading={i > frames.length - 40 ? "eager" : "lazy"}
                  width={48}
                  height={64}
                  className={`mt-4 h-16 w-12 object-cover transition-[opacity,filter] duration-150 ${selected ? "opacity-100" : "opacity-55 grayscale-[35%] group-hover:opacity-90"}`}
                />
                {selected && <span className="absolute inset-x-0 -bottom-2 h-0.5 bg-edge" />}
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
