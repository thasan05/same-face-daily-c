import "server-only";

import { cacheLife, cacheTag } from "next/cache";
import { readFile } from "node:fs/promises";
import path from "node:path";

import type { ArchiveIndex, Photo, RollingItem } from "./types";

/**
 * The public site reads only the manifest the archive engine publishes to the public bucket.
 * It holds no database credentials and keeps working if the database is unreachable.
 *
 *   SFE_PUBLIC_DIR       local folder mirroring the public bucket (development, tests, self-hosting)
 *   SFE_PUBLIC_BASE_URL  public bucket URL (production), e.g. https://pub-xxx.r2.dev
 */
async function readManifest<T>(name: string): Promise<T | null> {
  "use cache";
  cacheTag("archive");
  cacheLife("hours");
  const dir = process.env.SFE_PUBLIC_DIR;
  if (dir) {
    try {
      return JSON.parse(await readFile(path.join(dir, "manifest", "v1", name), "utf8")) as T;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw e;
    }
  }
  const base = process.env.SFE_PUBLIC_BASE_URL;
  if (!base) throw new Error("Set SFE_PUBLIC_BASE_URL (or SFE_PUBLIC_DIR for local development).");
  const res = await fetch(`${base.replace(/\/$/, "")}/manifest/v1/${name}`);
  // Not published yet. (Supabase Storage answers a missing public object with 400, R2 with 404.)
  if (res.status === 404 || res.status === 400) return null;
  if (!res.ok) throw new Error(`manifest ${name}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

const EMPTY_INDEX: ArchiveIndex = {
  schema: "sfe-index/1",
  generated_at: new Date(0).toISOString(),
  stats: {
    start_date: "2026-01-01",
    timezone: "Asia/Dhaka",
    current_day_number: 0,
    total_photographs: 0,
    latest_day_number: null,
    days_documented: 0,
    site_title: "SAME.FACE.EVERYDAY",
    instagram_username: "samefacedaily",
  },
  years: [],
  latest: [],
  artifacts: [],
  rolling: {},
};

export async function getIndex(): Promise<ArchiveIndex> {
  return (await readManifest<ArchiveIndex>("index.json")) ?? EMPTY_INDEX;
}

export async function getPhotosForYear(year: number): Promise<Photo[]> {
  const file = await readManifest<{ photos: Photo[] }>(`photos-${year}.json`);
  return file?.photos ?? [];
}

export async function getAllPhotos(): Promise<Photo[]> {
  const index = await getIndex();
  const years = await Promise.all(index.years.map((y) => getPhotosForYear(y.year)));
  return years.flat().sort((a, b) => a.day_number - b.day_number || a.day_sequence - b.day_sequence);
}

export async function getDay(day: number): Promise<{ photos: Photo[]; prev: number | null; next: number | null }> {
  const all = await getAllPhotos();
  const photos = all.filter((p) => p.day_number === day);
  const days = [...new Set(all.map((p) => p.day_number))];
  const i = days.indexOf(day);
  return {
    photos,
    prev: i > 0 ? days[i - 1] : (days.filter((d) => d < day).at(-1) ?? null),
    next: i >= 0 && i < days.length - 1 ? days[i + 1] : (days.find((d) => d > day) ?? null),
  };
}

export async function getRolling(window: number): Promise<RollingItem[]> {
  const file = await readManifest<{ items: RollingItem[] }>(`rolling-w${window}.json`);
  return file?.items ?? [];
}

/** Strip a photo to what client components need (keeps payloads small). */
export function slim(p: Photo) {
  return {
    id: p.id,
    d: p.day_number,
    date: p.capture_date,
    seq: p.day_sequence,
    w: p.width,
    h: p.height,
    lqip: p.lqip,
    a: p.assets,
  };
}
export type SlimPhoto = ReturnType<typeof slim>;
