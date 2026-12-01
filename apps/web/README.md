# Website (`apps/web`)

Next.js 16 museum site and owner-only admin dashboard for SAME.FACE.EVERYDAY.

- **Public pages** read only the manifest the archive engine publishes to the public bucket
  (`SFE_PUBLIC_BASE_URL`, or `SFE_PUBLIC_DIR` locally). They hold no database credentials.
- **Admin** (`/admin`) uses the restricted `sfe_admin_web` database role (`ADMIN_DATABASE_URL`).

```bash
pnpm install
cp .env.example .env.local   # then fill in
pnpm dev                     # http://localhost:3000
pnpm typecheck && pnpm lint && pnpm test:unit
BASE_URL=http://localhost:3000 pnpm test:e2e   # browser checks (needs Chrome)
```

See `docs/DEPLOYMENT.md` for Vercel settings.
