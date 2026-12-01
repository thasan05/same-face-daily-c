# Backups and disaster recovery

## What exists, where

| Data | Copy 1 | Copy 2 | Copy 3 |
|---|---|---|---|
| Original photographs | R2 `sfe-private/originals/` (by SHA-256) | The Instagram exports in Google Drive (never deleted) | Optional: `sfe backup mirror --dest /mnt/disk` |
| Exports as received | R2 `sfe-private/exports/` | Google Drive | Optional mirror |
| Database (chronology, corrections, history) | Supabase | Daily encrypted dump in R2 `sfe-private/backups/db/` | Supabase's own backups (paid plans) |
| Display variants, composites, films | R2 | — | Rebuildable from originals at any time |
| Code | GitHub | your clones | — |

Backups are encrypted with your **age public key**. The private key exists only in your password
manager and an offline copy. Retention: every backup from the last 14 days, the newest of each month
for 24 months, the newest of each year forever.

## Automatic checks

- Every backup records row counts in a sidecar file (`….dump.age.json`).
- On the 1st of each month (or with `sfe backup run --drill`), the fresh dump is restored into a
  temporary database before encryption and the row counts are compared. The result shows in
  **Admin → Overview → Last backup** ("restore last tested").
- The health check alerts you if no backup has succeeded for two days.

This procedure was rehearsed on 2 December 2026 with the real archive: dump as the restricted worker
role → encrypt → decrypt with the private key → restore into a brand-new database → all row counts
matched, the Day 298 correction was intact and role permissions worked.

## Recover from losing the database

1. Create a new, empty PostgreSQL database (a new Supabase project is fine) running the **same or a
   newer major version** than the `pg_dump` that made the backup (dumps from pg_dump 17 do not
   restore into PostgreSQL 16). Copy its owner URL.
2. On any machine with this repository and the engine installed (`uv sync` in
   `services/archive-engine`), download the newest backup and its `.json` file from R2
   (`sfe-private/backups/db/YYYY/MM/`) — e.g. from the Cloudflare dashboard.
3. Restore:
   ```bash
   sfe backup restore sfe-20270101T031700Z.dump.age --target "<new owner URL>" --identity sfe-backup-key.txt
   SFE_DATABASE_URL="<new owner URL>" sfe db migrate      # applies anything newer than the backup
   SFE_DATABASE_URL="<new owner URL>" sfe db create-login sfe_worker sfe_worker_login
   SFE_DATABASE_URL="<new owner URL>" sfe db create-login sfe_admin_web sfe_admin_login
   ```
   The restore refuses a database that already has an archive, recreates the roles, restores, and
   compares row counts with the backup's sidecar file.
4. Put the new worker URL in `/etc/sfe/sfe.env`, the new admin URL in Vercel, restart the worker and
   redeploy. Run `sfe enqueue publish_site`.
5. Anything imported after the backup is re-imported automatically: exports remain in Google Drive.
   To force it, in **Admin → Imports** use **Retry** on the affected exports.

## Recover from losing the server

Rent a new server and follow SETUP.md step 5 with the same `/etc/sfe/sfe.env` and Google key (both
in your password manager). Nothing else is stored only on the server.

## Recover from losing R2

1. Create new buckets and tokens (SETUP.md step 2) and update both configs.
2. Originals: copy them back from your mirror (`sfe backup mirror` target) into `sfe-private`, or
   re-import every export from Google Drive (originals are content-addressed, so the result is
   byte-identical): reset the collector rows and run a forced collection.
3. Rebuild everything derived: **Admin → Processing → Regenerate website images**, then
   **Update composites** and **Render films**, then **Republish the website**.

## Recover from losing access to GitHub

The code is in every clone, including `/opt/sfe` on the server. Push it to a new repository and
point `install-vps.sh` at it with `SFE_REPO=…`.

## Quarterly manual check (10 minutes)

1. Download the newest backup and its `.json`.
2. Restore it into a throw-away local database with `sfe backup restore … --identity …`.
3. Confirm the counts printed match the admin overview. This proves your private key still works.
