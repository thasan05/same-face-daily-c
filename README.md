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
Tests: 129 engine tests (real PostgreSQL, real export regression), 8 web unit tests, a 14-check
browser suite (plus the correction flow), CI on every push.

**Not yet done, because it needs your accounts and authorisation:**
- No Supabase project, R2 buckets, Google Cloud service account, VPS or Vercel project has been
  created or connected. Follow [SETUP.md](docs/SETUP.md).
- The Google Drive collector is tested against a faithful in-memory fake of the Drive API, not the
  real API. The first real run is the **Test connection** button in the admin.
- The R2 storage backend is tested against a local S3 emulator (moto), not R2 itself.
- The VPS installer was run successfully on Ubuntu 24.04 (fresh and repeat runs), but in a container
  without systemd, so the services were installed and not started there.
- The Docker files were written but not built (no Docker daemon was available).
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
