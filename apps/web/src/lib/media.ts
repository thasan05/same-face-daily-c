import type { Asset } from "./types";

/** Public bucket base URL for images, films and composites ("/media" in local development). */
export const MEDIA_BASE = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? "/media").replace(/\/$/, "");

export function mediaUrl(key: string): string {
  return `${MEDIA_BASE}/${key}`;
}

export function srcSet(assets: Asset[], format: Asset["f"]): string {
  return assets
    .filter((a) => a.f === format)
    .sort((a, b) => a.w - b.w)
    .map((a) => `${mediaUrl(a.k)} ${a.w}w`)
    .join(", ");
}

/** Smallest variant at least `minWidth` wide (or the largest available). */
export function pick(assets: Asset[], minWidth: number, format: Asset["f"] = "jpeg"): Asset | undefined {
  const list = assets.filter((a) => a.f === format).sort((a, b) => a.w - b.w);
  return list.find((a) => a.w >= minWidth) ?? list.at(-1);
}

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export function monthName(m: number): string {
  return MONTHS[m - 1];
}

/** "22 November 2026" — dates are calendar dates (no time zone conversion). */
export function formatDate(iso: string, opts: { year?: boolean } = {}): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}${opts.year === false ? "" : ` ${y}`}`;
}

export function padDay(n: number): string {
  return String(n).padStart(3, "0");
}
