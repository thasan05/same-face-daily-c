# Database

PostgreSQL 15 or newer. Migrations are plain SQL in `database/migrations/` and are applied in order,
once each, by `sfe db migrate` (history is kept in `archive.schema_migrations` with checksums; an
edited migration is refused — fix forward with a new file).

## Schemas

| Schema | Who can read it | Contents |
|---|---|---|
| `archive` | worker, admin site | all tables |
| `public_api` | everyone with a login, incl. Supabase `anon` | views of approved, verified photographs and safe columns |

## Tables (`archive`)

| Table | Purpose | Notes |
|---|---|---|
| `imports` | one row per export seen | SHA-256 makes re-imports no-ops; report and Markdown summary stored |
| `photos` | one row per Instagram image | media key, original SHA-256 and storage key (immutable), verification, visibility |
| `source_records` | every observation of a photo in an export | verbatim caption, parse results, parser version; append-only |
| `photo_metadata` | safe technical facts | source type, EXIF/GPS **presence flags only** |
| `date_overrides` | owner corrections | `day_number`, `capture_date`, `caption_display`, `approval`; supersede-only history |
| `chronology_warnings` | review queue | stable keys; status open / resolved / dismissed / obsolete |
| `photo_assets` | display variants | AVIF + JPEG widths; pipeline version |
| `face_analyses` | detection + alignment | landmarks, transform, status and reasons |
| `artifacts` | composites, contact sheets, films | exact input set + hash, so outputs are reproducible |
| `processing_jobs` | job queue | dedupe key, leases, retries, dead letter |
| `collector_files` | Google Drive items seen | stability counter, attempts, last error |
| `project_settings` | everything the owner can change | start date, time zone, Drive folder, notifications, About text… |
| `worker_heartbeats`, `backups`, `audit_logs`, `admin_users` | operations | audit log is append-only |

There is deliberately **no unique constraint** on day number or date: conflicting source records are
kept side by side and resolved by the owner.

## Effective chronology

`archive.photo_chronology` combines the latest observation with active corrections:

```
day_number   = correction ?? caption
capture_date = correction ?? caption date
caption      = correction (display only) ?? original caption
```

`public_api.photos` exposes rows with `visibility = 'public'` and `verification in ('verified',
'owner_verified')`, ordered by day number, with `day_sequence`/`day_count` for days with several photos.

## Roles

| Role | Used by | Can |
|---|---|---|
| `sfe_worker` | VPS worker (and backups) | read/insert/update archive tables; never update the audit log |
| `sfe_admin_web` | admin dashboard on Vercel | read archive; insert corrections, job requests, audit rows; change visibility, warning status, settings |
| `sfe_public_web` | (optional) anything public | read `public_api` views only |

Create login users for these roles with:

```bash
SFE_DATABASE_URL=<owner connection> sfe db create-login sfe_worker   sfe_worker_login
SFE_DATABASE_URL=<owner connection> sfe db create-login sfe_admin_web sfe_admin_login
```

Row Level Security is enabled on every table; roles without a policy see nothing. Triggers enforce:
original photo fields never change; photos, observations, corrections and audit entries can't be
deleted; corrections can only be superseded; every correction, visibility change, settings change
and warning resolution is written to the audit log with the acting user.

## Useful queries

```sql
-- Where does every photograph sit right now?
select day_number, capture_date, verification, visibility, original_caption
from archive.photo_chronology order by day_number;

-- History of corrections
select p.media_key, o.field, o.value, o.reason, o.created_by, o.created_at, o.superseded_at
from archive.date_overrides o join archive.photos p on p.id = o.photo_id order by o.id;

-- Today's day number
select archive.current_day_number();
```
