# Google Drive access

The worker reads the folder where Instagram's Accounts Center delivers the monthly export. It uses a
**service account**: a Google identity that belongs to your project, not to a person. You share the
export folder with it, like sharing with a friend, as a *Viewer*.

Why not a normal Google sign-in? A personal OAuth app left in "Testing" mode has its refresh tokens
expire after seven days, which would silently stop the automation. A service account never expires
and can only see what you share with it. It can never delete anything: the worker uses the read-only
Drive scope.

## Create the service account (once, ~10 minutes)

1. Go to <https://console.cloud.google.com/> with the Google account that owns the Drive.
2. Create a project, e.g. `same-face-everyday`.
3. **APIs & Services → Library** → search **Google Drive API** → **Enable**.
4. **IAM & Admin → Service Accounts → Create service account**. Name: `sfe-drive-reader`.
   Skip the optional role and user steps.
5. Open the new account → **Keys → Add key → Create new key → JSON**. A file downloads. Treat it
   like a password: it goes only to the server (`/etc/sfe/secrets/drive-service-account.json`),
   never into Git, e-mail or chat.
6. Copy the service account's e-mail address (looks like
   `sfe-drive-reader@same-face-everyday.iam.gserviceaccount.com`).

If your Google account is managed by an organisation, an administrator policy may block key
creation; a personal Gmail account does not have that restriction.

## Share the export folder

1. In Google Drive, find the folder where Instagram delivers exports (the transfer's destination).
2. **Share** → paste the service account e-mail → role **Viewer** → untick "Notify people" → Share.
3. Copy the folder's link (`https://drive.google.com/drive/folders/…`) and paste it into
   **Admin → Settings → Google Drive folder**. Press **Test connection**.

New files Meta adds to the folder inherit the share automatically.

## How collection works

- `sfe collect` runs every hour; it checks Drive only if the admin's polling interval (default 6 hours)
  has passed. **Check Google Drive now** in the admin forces a check.
- ZIP files anywhere under the folder (up to three levels deep) and extracted export folders are
  candidates. A candidate is imported only after two checks see the same size, checksum and
  modification time, and it is at least 30 minutes old — so an upload still in progress is never
  picked up half-written.
- After download, the file's MD5 must match what Google reports. A mismatch is retried up to five
  times, then shown under **Admin → Imports** with a **Retry** button.
- Nothing in Drive is ever moved, renamed or deleted.

## Alternative: OAuth user credentials

If a service account is impossible, set `SFE_DRIVE_AUTH_MODE=oauth_user` and point
`SFE_DRIVE_CREDENTIALS_FILE` at an *authorized user* JSON (client id, client secret, refresh token)
created with the read-only scope `https://www.googleapis.com/auth/drive.readonly`. Publish the
OAuth consent screen to **In production** first, or the token stops working after seven days.
