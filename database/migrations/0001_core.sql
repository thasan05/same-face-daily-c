-- SAME.FACE.EVERYDAY — core schema
-- Plain PostgreSQL 15+. Runs on Supabase or any Postgres.
-- Base tables live in schema "archive" (never exposed to the public).
-- The public site reads only views in schema "public_api" (see 0002, 0003).

create schema if not exists archive;
create schema if not exists public_api;

-- ── Roles (NOLOGIN groups; login users are created by `sfe db create-login`) ──────
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'sfe_worker') then
    create role sfe_worker nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'sfe_admin_web') then
    create role sfe_admin_web nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'sfe_public_web') then
    create role sfe_public_web nologin;
  end if;
end $$;

-- ── Settings ─────────────────────────────────────────────────────────────────────
create table archive.project_settings (
  key         text primary key,
  value       jsonb not null,
  description text,
  updated_at  timestamptz not null default now(),
  updated_by  text not null default current_user
);

insert into archive.project_settings (key, value, description) values
  ('start_date',              '"2026-01-01"',  'Day 1 of the project (ISO date). Day N = start_date + N - 1.'),
  ('timezone',                '"Asia/Dhaka"',  'IANA timezone in which a project day is counted.'),
  ('poll_interval_hours',     '6',             'How often the worker checks Google Drive.'),
  ('drive_folder_id',         'null',          'Google Drive folder that receives the Instagram exports.'),
  ('auto_publish_verified',   'true',          'Publish newly imported photos automatically when their chronology verifies.'),
  ('similar_hash_threshold',  '0',             'pHash distance at or below which two different files are flagged as similar.'),
  ('notifications',           '{"email": null, "telegram_chat_id": null, "on": ["import", "failure", "review"]}',
                                               'Where import reports and alerts are sent.'),
  ('site_title',              '"SAME.FACE.EVERYDAY"', 'Public site title.'),
  ('instagram_username',      '"samefacedaily"', 'Instagram account.');

-- ── Imports (one row per detected export) ─────────────────────────────────────────
create table archive.imports (
  id                     uuid primary key default gen_random_uuid(),
  source                 text not null check (source in ('drive', 'upload', 'local')),
  source_ref             text not null,               -- Drive file id or local path
  source_name            text not null,
  source_modified_at     timestamptz,
  source_bytes           bigint,
  source_sha256          text,
  source_storage_key     text,                        -- preserved copy in the private bucket
  structure_fingerprint  text,
  adapter                text,
  adapter_version        int,
  account                text,
  generated_at           timestamptz,
  coverage_from          timestamptz,
  coverage_to            timestamptz,
  full_history           boolean,
  display_offset_minutes int,
  status                 text not null default 'detected' check (status in (
                           'detected', 'downloading', 'downloaded', 'importing', 'completed',
                           'duplicate', 'failed', 'needs_attention')),
  attempts               int not null default 0,
  error                  text,
  counts                 jsonb not null default '{}',
  report                 jsonb,
  report_markdown        text,
  created_at             timestamptz not null default now(),
  started_at             timestamptz,
  finished_at            timestamptz
);
create unique index imports_completed_sha_uq on archive.imports (source_sha256)
  where status = 'completed' and source_sha256 is not null;
create index imports_created_idx on archive.imports (created_at desc);

-- ── Photos (canonical entity; one per Instagram media item) ───────────────────────
create table archive.photos (
  id                    uuid primary key default gen_random_uuid(),
  media_key             text not null unique,        -- Instagram media file stem
  first_import_id       uuid not null references archive.imports(id),
  original_sha256       text not null,
  original_storage_key  text not null,
  original_bytes        bigint not null,
  original_format       text not null,
  width                 int not null,
  height                int not null,
  phash                 text,
  media_kind            text not null default 'image',
  carousel_index        int not null default 0,
  carousel_size         int not null default 1,
  published_at          timestamptz,                 -- Instagram publication instant (UTC)
  published_text        text,                        -- exactly as rendered in the export
  actual_capture_at     timestamptz,                 -- only when reliably known (never invented)
  actual_capture_source text,
  lqip                  text,                        -- tiny base64 placeholder for the website
  verification          text not null default 'needs_review'
                          check (verification in ('verified', 'owner_verified', 'needs_review')),
  verification_reasons  text[] not null default '{}',
  visibility            text not null default 'pending' check (visibility in ('pending', 'public', 'hidden')),
  visibility_reason     text,
  absent_since_import   uuid references archive.imports(id),
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index photos_sha_idx on archive.photos (original_sha256);
create index photos_visibility_idx on archive.photos (visibility);

-- ── Source observations (append-only; caption versions live here) ───────────────
create table archive.source_records (
  id                  bigint generated always as identity primary key,
  import_id           uuid not null references archive.imports(id),
  photo_id            uuid not null references archive.photos(id),
  media_key           text not null,
  media_path          text not null,
  record_index        int,
  original_caption    text,                          -- verbatim, never modified
  published_at        timestamptz,
  published_text      text,
  updated_at_source   timestamptz,
  file_sha256         text not null,
  day_number          int,
  capture_date        date,
  caption_year        int,                           -- derived (captions carry no year)
  parsing_status      text not null,
  parsing_rule        text,
  parsing_confidence  numeric(3,2) not null default 0,
  parser_version      int not null,
  trailing_text       text,
  invalid_date        boolean not null default false,
  safe_metadata       jsonb not null default '{}',
  observed_at         timestamptz not null default now(),
  unique (import_id, media_path)
);
create index source_records_photo_idx on archive.source_records (photo_id, observed_at desc);

-- ── Safe technical metadata (never device ids or coordinates) ────────────────────
create table archive.photo_metadata (
  photo_id         uuid primary key references archive.photos(id),
  source_type      text,
  camera_position  text,
  publish_mode     text,
  exif_present     boolean not null default false,
  exif_camera_make text,
  exif_camera_model text,
  gps_present      boolean not null default false,  -- flag only; coordinates are never stored
  extra            jsonb not null default '{}',
  updated_at       timestamptz not null default now()
);

-- ── Manual corrections (survive every import; full history kept) ─────────────────
create table archive.date_overrides (
  id             bigint generated always as identity primary key,
  photo_id       uuid not null references archive.photos(id),
  field          text not null check (field in ('day_number', 'capture_date', 'caption_display', 'approval')),
  value          jsonb not null,
  reason         text not null check (length(trim(reason)) > 0),
  warning_id     bigint,
  created_by     text not null,
  created_at     timestamptz not null default now(),
  superseded_at  timestamptz,
  superseded_by  bigint references archive.date_overrides(id)
);
create unique index date_overrides_active_uq on archive.date_overrides (photo_id, field)
  where superseded_at is null;

-- ── Chronology warnings ──────────────────────────────────────────────────────────
create table archive.chronology_warnings (
  id                bigint generated always as identity primary key,
  key               text not null unique,
  kind              text not null check (kind in (
                      'unparsed_caption', 'duplicate_day', 'duplicate_date', 'missing_day', 'date_mismatch',
                      'caption_changed', 'identity_conflict', 'similar_photo', 'alignment_failed')),
  day_number        int,
  photo_ids         uuid[] not null default '{}',
  message           text not null,
  details           jsonb not null default '{}',
  suggestion        jsonb,
  status            text not null default 'open' check (status in ('open', 'resolved', 'dismissed', 'obsolete')),
  first_import_id   uuid references archive.imports(id),
  last_import_id    uuid references archive.imports(id),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  resolved_at       timestamptz,
  resolved_by       text,
  resolution        text
);
create index chronology_warnings_open_idx on archive.chronology_warnings (status, kind);
alter table archive.date_overrides
  add constraint date_overrides_warning_fk foreign key (warning_id) references archive.chronology_warnings(id);

-- ── Derived files ────────────────────────────────────────────────────────────────
create table archive.photo_assets (
  id               bigint generated always as identity primary key,
  photo_id         uuid not null references archive.photos(id),
  kind             text not null check (kind in ('display', 'aligned', 'face_crop')),
  variant          text not null,                  -- e.g. w640.avif
  width            int not null,
  height           int not null,
  format           text not null,
  bytes            bigint not null,
  sha256           text not null,
  bucket           text not null check (bucket in ('private', 'public')),
  storage_key      text not null,
  pipeline_version int not null,
  created_at       timestamptz not null default now(),
  unique (photo_id, kind, variant, pipeline_version)
);

create table archive.face_analyses (
  id               bigint generated always as identity primary key,
  photo_id         uuid not null references archive.photos(id),
  detector         text not null,
  detector_version text not null,
  status           text not null check (status in ('ok', 'no_face', 'multiple_faces', 'low_confidence',
                                                   'alignment_rejected', 'error')),
  face_count       int not null default 0,
  score            real,
  bbox             real[],                          -- x, y, w, h (original pixels)
  landmarks        real[],                          -- 5 points x,y (eyes, nose, mouth corners)
  roll_deg         real,
  inter_ocular_px  real,
  transform        real[],                          -- 2x3 similarity matrix into the aligned frame
  quality          jsonb not null default '{}',
  created_at       timestamptz not null default now(),
  unique (photo_id, detector_version)
);

create table archive.artifacts (
  id               uuid primary key default gen_random_uuid(),
  kind             text not null check (kind in ('rolling_average', 'monthly_composite', 'annual_composite',
                                                   'contact_sheet', 'timelapse', 'annual_film')),
  period_key       text not null,                   -- '2026', '2026-10', 'w30:d326'
  params           jsonb not null default '{}',
  input_photo_ids  uuid[] not null default '{}',
  input_hash       text not null,
  width            int,
  height           int,
  duration_seconds real,
  bytes            bigint,
  sha256           text,
  storage_key      text,
  is_public        boolean not null default false,
  status           text not null default 'ready' check (status in ('ready', 'failed', 'superseded')),
  pipeline_version int not null,
  created_at       timestamptz not null default now(),
  unique (kind, period_key, input_hash, pipeline_version)
);
create index artifacts_lookup_idx on archive.artifacts (kind, period_key, created_at desc);

-- ── Job queue (Postgres-backed; worker uses SKIP LOCKED + LISTEN/NOTIFY) ──────────
create table archive.processing_jobs (
  id             bigint generated always as identity primary key,
  kind           text not null,
  payload        jsonb not null default '{}',
  status         text not null default 'queued' check (status in ('queued', 'running', 'succeeded', 'failed', 'dead')),
  priority       int not null default 100,
  run_after      timestamptz not null default now(),
  attempts       int not null default 0,
  max_attempts   int not null default 5,
  dedupe_key     text,
  locked_by      text,
  locked_until   timestamptz,
  last_error     text,
  result         jsonb,
  created_by     text not null default current_user,
  created_at     timestamptz not null default now(),
  started_at     timestamptz,
  finished_at    timestamptz
);
create index processing_jobs_ready_idx on archive.processing_jobs (status, priority, run_after);
create unique index processing_jobs_dedupe_uq on archive.processing_jobs (dedupe_key)
  where dedupe_key is not null and status in ('queued', 'running');

-- ── Google Drive collector state ─────────────────────────────────────────────────
create table archive.collector_files (
  drive_file_id   text primary key,
  name            text not null,
  mime_type       text,
  size_bytes      bigint,
  md5             text,
  modified_time   timestamptz,
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  stable_polls    int not null default 0,
  status          text not null default 'seen' check (status in ('seen', 'queued', 'imported', 'ignored', 'failed')),
  import_id       uuid references archive.imports(id),
  note            text
);

-- ── Operations ───────────────────────────────────────────────────────────────────
create table archive.worker_heartbeats (
  worker      text primary key,
  last_seen   timestamptz not null default now(),
  version     text,
  info        jsonb not null default '{}'
);

create table archive.backups (
  id               bigint generated always as identity primary key,
  started_at       timestamptz not null default now(),
  finished_at      timestamptz,
  status           text not null default 'running' check (status in ('running', 'succeeded', 'failed')),
  kind             text not null default 'database',
  storage_key      text,
  bytes            bigint,
  sha256           text,
  error            text,
  restore_tested_at timestamptz,
  restore_result   jsonb
);

create table archive.audit_logs (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor       text not null,
  action      text not null,
  table_name  text,
  row_id      text,
  before      jsonb,
  after       jsonb,
  context     jsonb not null default '{}'
);
create index audit_logs_at_idx on archive.audit_logs (at desc);

-- Admin dashboard users (owner login). Password hashes only (scrypt), never plaintext.
create table archive.admin_users (
  id             uuid primary key default gen_random_uuid(),
  email          text not null unique,
  password_hash  text not null,
  created_at     timestamptz not null default now(),
  last_login_at  timestamptz,
  failed_logins  int not null default 0,
  locked_until   timestamptz
);
