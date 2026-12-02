import type { Asset, Photo } from "./types";

/** Compact per-day entry for interactive client components (keeps page payloads small). */
export type Frame = {
  id: string;
  d: number;            // day number
  date: string;         // YYYY-MM-DD
  n: number;            // photographs that day
  t: string;            // 320px JPEG thumbnail key
  hero: Asset[];        // 640/1080/1600 variants
  w: number;
  h: number;
  lqip: string | null;
  seq: number;
  caption?: string | null;
  face?: Record<string, string>; // aligned face crops by width
  c?: string | null;             // the day's shirt colour
};

export function toFrames(photos: Photo[], opts: { all?: boolean; captions?: boolean } = {},
                         heroWidths = [640, 1080, 1600]): Frame[] {
  const out: Frame[] = [];
  for (const p of photos) {
    if (!opts.all && p.day_sequence !== 1) continue;
    const thumb = p.assets.find((a) => a.f === "jpeg" && a.v.startsWith("w320")) ??
      p.assets.filter((a) => a.f === "jpeg").sort((a, b) => a.w - b.w)[0];
    if (!thumb) continue;
    const maxW = Math.max(...p.assets.map((a) => a.w));
    const hero = p.assets.filter((a) => heroWidths.includes(a.w) || (a.w === maxW && a.w < Math.max(...heroWidths)));
    out.push({ id: p.id, d: p.day_number, date: p.capture_date, n: p.day_count, t: thumb.k, hero, w: p.width,
      h: p.height, lqip: p.lqip, seq: p.day_sequence, ...(opts.captions ? { caption: p.caption } : {}),
      ...(p.face ? { face: p.face } : {}), c: p.colours?.shirt ?? null });
  }
  return out;
}
