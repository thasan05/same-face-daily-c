# SAME.FACE.EVERYDAY

A permanent, self-operating archive for the daily self-portrait project
[@samefacedaily](https://www.instagram.com/samefacedaily/), started 1 January 2026.

Every month Instagram exports the account to Google Drive. The archive engine collects the export,
reads the day number and date written in each caption, keeps every original unchanged, flags anything
that disagrees with the calendar for the owner to decide, renders website images, face-aligned
averages, contact sheets and films, and publishes the result to an interactive website.
Routine operation needs no commands and no AI service.

| Part | Path | What it does |
|---|---|---|
| Archive engine | `services/archive-engine/` | Python worker (`sfe`): Drive collection, import, chronology, storage, vision, video, backups |
| Website + admin | `apps/web/` | Next.js museum site and owner-only dashboard |
| Database | `database/migrations/` | Plain PostgreSQL migrations (Supabase or any Postgres ≥ 15) |
| Infrastructure | `infrastructure/` | VPS install/update scripts, systemd units, Docker files |
| Documentation | `docs/` | Start with **[SETUP.md](docs/SETUP.md)** |

## Documentation

- [SETUP.md](docs/SETUP.md): from zero to a running archive, step by step
- [ARCHITECTURE.md](docs/ARCHITECTURE.md): how the parts fit and why
- [IMPORT_FORMAT.md](docs/IMPORT_FORMAT.md): the Instagram export, caption grammar and chronology rules
- [DATABASE.md](docs/DATABASE.md): schema, roles, security
- [GOOGLE_DRIVE.md](docs/GOOGLE_DRIVE.md): connecting the export folder
- [DEPLOYMENT.md](docs/DEPLOYMENT.md): Vercel, VPS, updates, secrets
- [BACKUP_RECOVERY.md](docs/BACKUP_RECOVERY.md): backups and disaster recovery
- [TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md): what to do when something looks wrong
- [ASSESSMENT.md](docs/ASSESSMENT.md): the original inspection of the November 2026 export

## Status (2 December 2026)

**Built and verified locally with the real November 2026 export (326 photographs):**
caption parsing (326/326), chronology checks (324 verified; Day 288/298 and Day 276 flagged with
correct suggestions), transactional idempotent import, private originals, metadata-free variants,
face alignment (326/326), rolling averages, composites, contact sheets, timelapse and 2026 film,
the full website and admin in a real browser (including applying the Day 288 → 298 correction and
seeing it published), encrypted backup with restore drill, and a full disaster-recovery restore.
Tests: 130 engine tests (real PostgreSQL, real export regression), 8 web unit tests, a 14-check
browser suite (plus the correction flow), CI on every push.

**Deployed so far (2 December 2026):**
- Supabase project `same-face-everyday` (Mumbai): all migrations applied, worker and admin logins,
  the owner's admin account, buckets `sfe-private` and `sfe-public`, an S3 access key.
- The worker runs on GitHub Actions (`.github/workflows/worker.yml`) once the `SFE_SECRETS`
  secret exists; the website deploys on Vercel. See [DEPLOYMENT.md](docs/DEPLOYMENT.md).

**Not yet verified against the real services:**
- The first GitHub Actions run will be the first real test of Supabase Storage through its S3
  API (the backend is tested against a local S3 emulator) and of the pooled database connection.
- The Google Drive collector is tested against a faithful in-memory fake of the Drive API, not the
  real API. Drive access (workload identity) and the folder link are still to be set up.
- The admin connects to Supabase with TLS but without verifying Supabase's own CA; add it as
  `ADMIN_DATABASE_CA` for full verification.
- The VPS installer and Docker files remain available but are not used by the live setup.
- The JSON export adapter has never seen a real JSON export from this account.
- The December 2026 export will be the first test of media-key stability across exports and of a
  real monthly (partial) export.

## Development

```bash
# engine
cd services/archive-engine && uv sync --extra dev
uv run pytest                                            # needs SFE_TEST_DATABASE_URL for DB tests
SFE_REAL_EXPORT=/path/to/export.zip uv run pytest -m realzip
uv run sfe inspect /path/to/export.zip

# website
cd apps/web && pnpm install && pnpm dev
```

Personal photographs, exports and secrets are **never** committed. Run `scripts/install-hooks.sh`
once after cloning; CI enforces the same rule.
