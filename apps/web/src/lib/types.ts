/** Shapes of the public manifest written by the archive engine (manifest/v1/*.json). */

export type Asset = {
  v: string; // e.g. "w640.avif"
  w: number;
  h: number;
  f: "avif" | "webp" | "jpeg";
  k: string; // storage key in the public bucket
};

export type Photo = {
  id: string;
  day_number: number;
  capture_date: string; // YYYY-MM-DD
  caption: string | null;
  published_at: string | null;
  width: number;
  height: number;
  day_sequence: number;
  day_count: number;
  lqip: string | null;
  assets: Asset[];
  /** Aligned face crops (eyes always in the same place), by width: { "384": key, "768": key }. */
  face?: Record<string, string>;
  /** Colours of the day sampled from the aligned frame. */
  colours?: { shirt?: string | null; wall?: string | null };
};

export type Artifact = {
  id: string;
  kind: "monthly_composite" | "annual_composite" | "contact_sheet" | "timelapse" | "annual_film" | "rolling_average";
  period_key: string;
  params: Record<string, unknown>;
  input_count: number;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  bytes: number | null;
  storage_key: string;
  created_at: string;
};

export type Stats = {
  start_date: string;
  timezone: string;
  current_day_number: number;
  total_photographs: number;
  latest_day_number: number | null;
  days_documented: number;
  site_title: string;
  instagram_username: string;
};

export type ArchiveIndex = {
  schema: string;
  generated_at: string;
  stats: Stats;
  years: { year: number; count: number; first_day: number; last_day: number; file: string }[];
  latest: Photo[];
  artifacts: Artifact[];
  rolling: Record<string, string>;
  about?: string;
};

export type RollingItem = { day: number; from_day: number; count: number; k: string };
