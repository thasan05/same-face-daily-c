# Deployment

| Part | Platform | How it updates |
|---|---|---|
| Website + admin | Vercel (project root `apps/web`) | Every push to `main` deploys automatically |
| Worker | Ubuntu 24.04 VPS, systemd | `sudo bash /opt/sfe/infrastructure/deployment/update.sh` |
| Database | Supabase (or any PostgreSQL ≥ 15) | `update.sh` applies new migrations (needs `/etc/sfe/migrate.env`) |
| Storage | Cloudflare R2 (or any S3-compatible service) | — |

First-time setup is in [SETUP.md](SETUP.md). Nothing is deployed or connected automatically by
this repository: every account is created and authorised by the owner.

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
