# Architecture

SAME.FACE.EVERYDAY has three moving parts and two storage places. Nothing depends on an AI
service at runtime, and every part can be replaced without touching the others.

```
Instagram ──monthly export──▶ Google Drive (never modified)
                                   │ read-only service account
                                   ▼
┌──────────────── Linux VPS (no open ports except SSH) ───────────────────┐
│  sfe (Python)   systemd: worker (always on) + timers                    │
│    collect (hourly; obeys the admin's interval) → import → jobs         │
│    jobs: variants · face analysis · composites · films · publish ·      │
│          notify · re-check chronology                                   │
│    health (15 min, heartbeat to an outside monitor) · backup (daily)    │
└──────────────┬───────────────────────────────────────┬──────────────────┘
               │ sfe_worker role                       │ S3 API
               ▼                                       ▼
     PostgreSQL (Supabase)                  Cloudflare R2
     archive.*   private tables             sfe-private  originals, exports, backups,
     public_api.* views for the site                     display variants, aligned faces
               ▲                            sfe-public   approved variants, composites,
               │ sfe_admin_web role                      films, manifest/v1/*.json
               │                                       ▲
     ┌─────────┴───────────── Vercel ──────────────────┴──────────┐
     │  Next.js 16                                                 │
     │  /admin  (owner login; writes corrections & job requests)   │
     │  public pages read ONLY manifest/v1 from the public bucket  │
     └─────────────────────────────────────────────────────────────┘
```

## Principles

- **The caption is the source of chronology.** Day number and date come from the caption; the
  configured start date (1 January 2026) and the project time zone (Asia/Dhaka) are used to check
  them. Filenames, folders, media IDs and Instagram timestamps never decide order.
- **Nothing is corrected silently.** Disagreements become review items with evidence and, where
  it is strong, a suggestion. Only the owner's correction changes where a photograph sits.
- **Corrections are separate from source data.** `source_records` keeps every caption as seen in
  every export (append-only); `date_overrides` keeps the owner's corrections (supersede-only).
  The effective chronology is a view combining the two, so re-imports can never undo a correction.
- **Originals are immutable and private.** Stored once under their SHA-256, never overwritten,
  never published. The public bucket only ever holds approved, metadata-free display variants.
- **The public site has no database credentials.** It reads a small set of JSON files the worker
  publishes, so a database outage cannot take the site down, and in twenty years the archive can be
  re-presented by any static site that reads those files.
- **The VPS accepts no inbound connections.** The admin site writes job requests into the
  database; the worker picks them up (LISTEN/NOTIFY wakes it instantly).

## Components

| Component | Where | Technology | Notes |
|---|---|---|---|
| Archive engine | `services/archive-engine` | Python 3.12, psycopg 3, Pillow, OpenCV (YuNet), FFmpeg | One CLI, `sfe`. See `sfe --help`. |
| Database | `database/migrations` | PostgreSQL 15+ | Plain SQL; Supabase-specific features are not required. |
| Website + admin | `apps/web` | Next.js 16 (Cache Components), React 19, Tailwind 4 | Deployed on Vercel. |
| Scheduling | `infrastructure/systemd` | systemd service + timers | Docker alternative in `infrastructure/docker`. |

## Data flow for a monthly export

1. Meta writes a ZIP into the Google Drive folder.
2. `sfe collect` (hourly) sees it, waits until two checks agree it has stopped changing and it is
   30 minutes old, downloads it, verifies the MD5 Google reports.
3. `import_export` checks the file's SHA-256 against completed imports (duplicates change nothing),
   reads the HTML (or JSON), derives the export's timestamp offset from its own header, parses every
   caption, and stores originals in the private bucket.
4. In **one transaction** it records the observations, creates new photographs, flags edited
   captions and identity conflicts, re-checks the chronology of the whole archive, and publishes new
   photographs whose day number and date agree.
5. Jobs follow: display variants → face analysis → composites → films → publish → notify.
6. Publishing mirrors approved variants to the public bucket, writes `manifest/v1/*.json`, and calls
   the website's revalidation endpoint. The site updates on the next visits.

## Why these choices (vs. the original brief)

| Brief | Built | Reason |
|---|---|---|
| MediaPipe | OpenCV YuNet (in OpenCV) | Legacy MediaPipe API removed; YuNet needs no extra dependency and found 326/326 faces. Alignment is rigid, so 5 landmarks suffice. |
| Five R2 buckets | Two (private, public) | The security boundary that matters is public vs private; fewer credentials to get right. |
| rclone or OAuth | Drive API with a service account | No refresh tokens that expire (OAuth apps in "Testing" expire tokens after 7 days). |
| Supabase Auth | Owner login in the app (scrypt, signed cookie) | Portable to any Postgres; one account; no extra service. |
| Site reads Supabase | Site reads the published manifest | Site survives database outages; no secrets on the public deployment. |

## Repository map

```
apps/web/                     website + admin
services/archive-engine/      sfe package (collectors, importers, parsers, processing, storage,
                              vision, reports, notifications), tests
database/migrations/          0001…  applied in order by `sfe db migrate`
infrastructure/systemd/       units and timers
infrastructure/deployment/    install-vps.sh, update.sh, sfe.env.example
infrastructure/docker/        Dockerfile + compose (alternative to systemd)
docs/                         this documentation
scripts/                      repository guards (no photos, exports or secrets in Git)
```
