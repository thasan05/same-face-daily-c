# Setting up SAME.FACE.EVERYDAY

This guide takes the archive from this repository to a running site. Do the steps in order; each
takes 5–20 minutes. Nothing here needs code changes. Keep a password manager open: you will create
several secrets, and each one is needed again only if you rebuild the server.

**You will create:** a Supabase project (database), a Cloudflare R2 account (photo storage),
a Google Cloud service account (to read Google Drive), a small Linux server (the worker),
a Vercel project (the website) and, optionally, a healthchecks.io check (alerts if the server stops).
Check each provider's current pricing; at this archive's size (≈100 MB of new photos a year,
under 1 GB of derived files) most of them fit in their free or entry tiers.

---

## 1. Database (Supabase)

1. Create a project at supabase.com. Choose the region closest to the server you will rent
   (e.g. Singapore for Bangladesh). Save the database password in your password manager.
2. Open **Connect** and copy the **Session pooler** connection string (it works over IPv4, which
   most servers have). Replace `[YOUR-PASSWORD]`. This is the **owner URL**; it is used only for
   migrations and to create the restricted logins below. Do not put it in the website.
3. The free tier pauses projects that have no activity for a week; the worker's hourly checks keep
   the project active. For a decades-long archive, consider a paid plan for its daily backups.

## 2. Photo storage (Cloudflare R2)

1. In the Cloudflare dashboard open **R2** and create two buckets: `sfe-private` and `sfe-public`.
2. Open `sfe-public` → **Settings** → **Public access** and enable the **r2.dev** URL. Copy it
   (e.g. `https://pub-1234.r2.dev`). It is fine for a start; when you buy a domain, connect it here
   instead (Cloudflare recommends a custom domain for production traffic).
3. Leave `sfe-private` without public access.
4. **R2 → Manage API tokens → Create token**, twice:
   - `sfe-worker`: *Object Read & Write*, limited to both buckets.
   - `sfe-admin-read`: *Object Read only*, limited to `sfe-private`.
   Save each Access Key ID and Secret. Also copy the **S3 endpoint**
   (`https://<account-id>.r2.cloudflarestorage.com`).
5. Optional but recommended: on `sfe-private`, add a bucket lock / retention rule for the
   `originals/` prefix if your account offers it, so originals cannot be deleted even with a key.

## 3. Google Drive access

Follow [GOOGLE_DRIVE.md](GOOGLE_DRIVE.md). You end with a JSON key file and the Drive folder shared
with the service account.

## 4. Backup key (on your own computer)

Install [age](https://age-encryption.org) and run:

```bash
age-keygen -o sfe-backup-key.txt
```

The file contains a **private key** (`AGE-SECRET-KEY-…`) and prints a **public key** (`age1…`).
Store the whole file in your password manager and somewhere offline. Only the public key goes on the
server, so a stolen server cannot read your backups. Without the private key, backups cannot be
restored — do not lose it.

## 5. Server

Rent a small Ubuntu 24.04 server (2 vCPU, 4 GB RAM, 40 GB disk is plenty; e.g. Hetzner, DigitalOcean,
Vultr, Linode). Use SSH keys, not passwords. Then, on the server:

```bash
# firewall: only SSH in
sudo ufw allow OpenSSH && sudo ufw --force enable

# install everything (safe to run again later to update)
git clone https://github.com/thasan05/same-face-everyday-c.git /tmp/sfe
sudo bash /tmp/sfe/infrastructure/deployment/install-vps.sh
```

### Database migrations and logins (once)

```bash
sudo tee /etc/sfe/migrate.env >/dev/null <<'EOF'
SFE_MIGRATE_DATABASE_URL=postgresql://postgres.xxxx:PASSWORD@aws-0-REGION.pooler.supabase.com:5432/postgres
EOF
sudo chmod 600 /etc/sfe/migrate.env
owner() { sudo bash -c "set -a; . /etc/sfe/migrate.env; SFE_DATABASE_URL=\$SFE_MIGRATE_DATABASE_URL /opt/sfe/services/archive-engine/.venv/bin/sfe $*"; }
owner db migrate
owner db create-login sfe_worker sfe_worker_login
owner db create-login sfe_admin_web sfe_admin_login
```

Each `create-login` prints a password once: save both. Supabase pooler users are written
`<user>.<project-ref>`, so the worker URL looks like
`postgresql://sfe_worker_login.xxxx:PASSWORD@aws-0-REGION.pooler.supabase.com:5432/postgres`.

### Settings file

```bash
sudo nano /etc/sfe/sfe.env
```

Fill in (the template explains each line):
- `SFE_DATABASE_URL`: the **worker** URL from above (not the owner URL).
- `SFE_S3_ENDPOINT`, `SFE_S3_ACCESS_KEY_ID`, `SFE_S3_SECRET_ACCESS_KEY`: the `sfe-worker` token.
- `SFE_PUBLIC_MEDIA_BASE_URL`: the r2.dev URL.
- `SFE_DRIVE_CREDENTIALS_FILE=/etc/sfe/secrets/drive-service-account.json`.
- `SFE_SMTP_*`: an e-mail account that can send (your provider's SMTP settings or a service such as
  Resend, Postmark or Brevo). Optional `SFE_TELEGRAM_BOT_TOKEN`.
- `SFE_BACKUP_AGE_RECIPIENT`: the `age1…` public key.
- `SFE_ADMIN_URL`, `SFE_SITE_REVALIDATE_URL`, `SFE_REVALIDATE_SECRET`: fill after step 7.

Copy the Google key to the server and lock it down:

```bash
sudo install -o root -g sfe -m 0640 drive-service-account.json /etc/sfe/secrets/drive-service-account.json
```

Create your admin login and start everything:

```bash
sudo -u sfe bash -c 'set -a; . /etc/sfe/sfe.env; /opt/sfe/services/archive-engine/.venv/bin/sfe admin set-user you@example.com'
sudo systemctl enable --now sfe-worker sfe-collect.timer sfe-health.timer sfe-backup.timer
```

## 6. Outage alerts (healthchecks.io, optional but recommended)

Create a check with period **15 minutes** and grace **1 hour**. Put its ping URL in
`SFE_HEALTHCHECK_URL` and restart the worker (`sudo systemctl restart sfe-worker`). If the server
stops, healthchecks.io e-mails you — the server cannot tell you itself that it is down.

## 7. Website (Vercel)

1. Import the GitHub repository in Vercel. Set **Root Directory** to `apps/web`. Framework: Next.js.
2. Environment variables (see `apps/web/.env.example`):
   - `SFE_PUBLIC_BASE_URL` and `NEXT_PUBLIC_MEDIA_BASE_URL`: the r2.dev URL
   - `NEXT_PUBLIC_SITE_URL`: the Vercel address, e.g. `https://same-face-everyday.vercel.app`
   - `SFE_REVALIDATE_SECRET`: a long random string (also put it in the server's `sfe.env`)
   - `ADMIN_DATABASE_URL`: the **admin** login URL. Use Supabase's *Transaction pooler* (port 6543).
   - `ADMIN_SESSION_SECRET`: another long random string (at least 32 characters)
   - `ADMIN_R2_ENDPOINT`, `ADMIN_R2_BUCKET=sfe-private`, `ADMIN_R2_ACCESS_KEY_ID`,
     `ADMIN_R2_SECRET_ACCESS_KEY`: the `sfe-admin-read` token
3. Deploy. Then set `SFE_ADMIN_URL` (the site address) and
   `SFE_SITE_REVALIDATE_URL=https://<site>/api/revalidate` in `/etc/sfe/sfe.env` and restart the worker.

Generate random strings with `openssl rand -base64 48`.

## 8. First run

1. Open `https://<site>/admin`, sign in.
2. **Settings** → paste the Google Drive folder link → **Save** → **Test connection**. Refresh after a
   few seconds: it should name the folder and list the exports it can see.
3. Add your e-mail under Notifications, save, and **Send a test message**.
4. **Imports** → **Check Google Drive now**. The November export is collected on the next two checks
   (the collector waits until a file has stopped changing). A full first import with all images,
   composites and films takes about 30 minutes; you get an e-mail when the import is done.
5. **Review**: resolve the two known items (Day 288 → 298, Day 276 date). Each has a one-click
   suggestion.

From then on nothing needs to be run by hand. Each monthly export is imported automatically, you are
e-mailed a report, and anything that needs a decision appears under **Review**.

## Later: your own domain

Buy a domain, add it to Vercel (website) and to the `sfe-public` bucket in R2 (images, e.g.
`media.example.com`). Update `SFE_PUBLIC_BASE_URL`, `NEXT_PUBLIC_MEDIA_BASE_URL`,
`NEXT_PUBLIC_SITE_URL` in Vercel and `SFE_PUBLIC_MEDIA_BASE_URL`, `SFE_ADMIN_URL`,
`SFE_SITE_REVALIDATE_URL` on the server, then redeploy and restart. No data moves.
