# Deployment

The live setup (December 2026) costs nothing and needs no server:

| Part | Platform | How it updates |
|---|---|---|
| Website + admin | Vercel (project root `apps/web`) | Every push to `main` deploys automatically |
| Worker | GitHub Actions, every 3 hours (`.github/workflows/worker.yml`), and back-to-back while work is queued | Uses the code on `main` at each run |
| Database | Supabase Postgres (project `same-face-daily`, Mumbai) | `database.yml` workflow, or Supabase's SQL editor |
| Storage | Supabase Storage, buckets `sfe-private` and `sfe-public` | — |

A VPS worker (below) remains supported; use it instead of GitHub Actions if runs ever need more
than ~20 minutes or the schedule proves too coarse. Nothing is deployed or connected automatically
by this repository: every account is created and authorised by the owner.

## GitHub Actions mode

Each run of **Archive worker** does `sfe tick`: check Google Drive (at the interval set in the
admin), process queued jobs for up to 18 minutes, take the daily encrypted database backup (with a
restore drill into a scratch PostgreSQL on the 1st of each month), and record health. Work left
over stays queued for the next run. The repository is public, so its Actions logs are public: the
worker prints only step outcomes and counts. Errors are stored in the database and shown in the
admin's Processing page.

**Settings.** Everything secret is in one repository secret, `SFE_SECRETS`, written as lines of
`NAME=value`:

```
SFE_DATABASE_URL=postgresql://sfe_worker_login.<ref>:<password>@aws-1-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require
SFE_S3_ENDPOINT=https://<ref>.storage.supabase.co/storage/v1/s3
SFE_S3_REGION=ap-south-1
SFE_S3_ACCESS_KEY_ID=…
SFE_S3_SECRET_ACCESS_KEY=…
SFE_PUBLIC_MEDIA_BASE_URL=https://<ref>.supabase.co/storage/v1/object/public/sfe-public
SFE_REVALIDATE_SECRET=…            (same value as on Vercel)
SFE_BACKUP_AGE_RECIPIENT=age1…     (public key; keep the private key offline)
# optional: SFE_OWNER_DATABASE_URL (enables the migrations workflow), SFE_HEALTHCHECK_URL,
#           SFE_SMTP_* and SFE_TELEGRAM_BOT_TOKEN for notifications
```

Non-secret Actions **variables**: `SFE_SITE_URL` (`https://same-face-daily-c.vercel.app`; the worker calls `<site>/api/revalidate`),
and, once Google Drive is set up, `GCP_WIF_PROVIDER` and `GCP_SERVICE_ACCOUNT`.

Use the session pooler (port 5432) for the worker: GitHub runners have no IPv6, and Supabase's
direct connection is IPv6-only. The admin on Vercel uses the transaction pooler (port 6543).

**Google Drive.** Run `infrastructure/deployment/gcp-drive-setup.sh` in Google Cloud Shell. It
creates a service account with no key file that only this repository's `main`-branch workflow runs
can use (workload identity federation), prints the two variables, and the email to share the Drive
folder with. Then paste the folder link in the admin.

**Migrations.** New files in `database/migrations/` are applied by the **Database migrations**
workflow when `SFE_OWNER_DATABASE_URL` (the `postgres` user via the session pooler) is in
`SFE_SECRETS`. Without it, paste the new migration into Supabase's SQL editor, followed by
`insert into archive.schema_migrations (version, checksum) values ('<file>', '<sha256 of the file>');`
(`sha256sum database/migrations/<file>`), so `sfe db migrate` stays consistent.

**Logins.** The worker and admin connect as `sfe_worker_login` and `sfe_admin_login`. To change a
password, in the SQL editor: `alter role sfe_worker_login password '<new>';` then update the secret.

**Free-tier limits.** Supabase Storage free is 1 GB. Each photo is kept once as an original
(~0.27 MB) plus four display sizes in AVIF and JPEG (~0.5 MB), stored once in whichever bucket
matches its visibility; with films, composites and daily backups expect roughly 300–450 MB a year.
Another build in the same project already uses ~270 MB of its own buckets. Watch
*Project → Usage*; Supabase Pro or Cloudflare R2 are the next steps when it fills.
Supabase pauses free projects after a week with no database activity; the worker's runs every
3 hours keep it active. Admin changes (corrections, hiding) reach the public site on the next run.

## Worker on a VPS

`infrastructure/deployment/install-vps.sh` is idempotent. It installs FFmpeg, age, the PostgreSQL
client (version 17 by default — it must be at least the server's version for `pg_dump`), `uv`, a
`sfe` system user, the code in `/opt/sfe`, the Python environment, a settings template at
`/etc/sfe/sfe.env`, and the systemd units.

| Unit | Type | Schedule | Does |
|---|---|---|---|
| `sfe-worker.service` | always on | — | runs jobs; wakes instantly on new jobs (LISTEN/NOTIFY); restarts on failure |
| `sfe-collect.timer` | timer | hourly | checks Google Drive if the admin interval has passed; recovers interrupted imports |
| `sfe-health.timer` | timer | every 15 min | health checks, heartbeat ping, daily storage measurement, alert e-mails |
| `sfe-backup.timer` | timer | daily 03:17 Dhaka | encrypted database backup; restore drill on the 1st of each month |

All units run as `sfe`, with a read-only filesystem except `/var/lib/sfe`. The server accepts no
inbound connections besides SSH.

Logs: `journalctl -u sfe-worker -f` (JSON lines), `journalctl -u sfe-collect`, `systemctl list-timers 'sfe-*'`.

### Restore-drill database (optional)

Set `SFE_RESTORE_TEST_URL` to a PostgreSQL server where the worker may create and drop a temporary
database (e.g. a local `postgres` installed on the VPS: `sudo apt install postgresql` and a role
with `CREATEDB`). Without it, backups are still made; only the monthly automatic proof is skipped.

### Docker alternative

`infrastructure/docker/Dockerfile` and `docker-compose.yml` run the same commands in containers
(worker, scheduler loop, optional local PostgreSQL). **Not yet built or tested in CI**; the systemd
install is the tested path.

## Website on Vercel

- Root directory `apps/web`, framework Next.js, Node 22. Build command `pnpm build`.
- Environment variables are listed in `apps/web/.env.example`. Public pages need only
  `SFE_PUBLIC_BASE_URL`, `NEXT_PUBLIC_MEDIA_BASE_URL`, `NEXT_PUBLIC_SITE_URL`,
  `SFE_REVALIDATE_SECRET`. The admin additionally needs `ADMIN_DATABASE_URL`,
  `ADMIN_SESSION_SECRET` and the read-only `ADMIN_R2_*` token.
- Public pages are static with a one-hour cache and are refreshed when the worker calls
  `/api/revalidate` after publishing (stale-while-revalidate: the first visit after a publish may
  still show the previous version; later visits show the new one).
- Images are pre-rendered by the worker and served from R2; Vercel image optimisation is not used.

### Self-hosting the website instead

`pnpm build && pnpm start` on any Node 22 host works. Set `SFE_PUBLIC_DIR` to a folder that mirrors
the public bucket and `NEXT_PUBLIC_MEDIA_BASE_URL=/media` to serve images from that folder.

## Updating

```bash
sudo bash /opt/sfe/infrastructure/deployment/update.sh   # code + Python deps + migrations + restart
```

Website updates deploy from Git. Database migrations are backwards-compatible additions; deploy the
worker update (which migrates) before or together with the website.

## Secrets inventory

| Secret | Lives in | Rotate by |
|---|---|---|
| Database owner URL | `/etc/sfe/migrate.env` (root only) and your password manager | Supabase → reset password |
| Worker DB login | `/etc/sfe/sfe.env` | `sfe db create-login sfe_worker sfe_worker_login` (resets password) |
| Admin DB login | Vercel env | `sfe db create-login sfe_admin_web sfe_admin_login` |
| R2 tokens | `sfe.env` (worker), Vercel (admin read-only) | Cloudflare → R2 → API tokens |
| Google service-account key | `/etc/sfe/secrets/` | Google Cloud → Keys → delete + create |
| `ADMIN_SESSION_SECRET` | Vercel | change it (signs everyone out) |
| `SFE_REVALIDATE_SECRET` | Vercel + `sfe.env` | change both |
| Backup private key | your password manager + offline copy | never on any server |
| Admin password | database (scrypt hash) | `sfe admin set-user you@example.com` |
