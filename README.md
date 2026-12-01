# SAME.FACE.EVERYDAY

A permanent, self-operating archive for the daily self-portrait project
[@samefacedaily](https://www.instagram.com/samefacedaily/) (started 1 January 2026).

| Part | Path | What it does |
|---|---|---|
| Archive engine | `services/archive-engine/` | Python worker: collects monthly Instagram exports from Google Drive, rebuilds the day-number chronology from captions, preserves originals, renders variants, composites and films. |
| Website | `apps/web/` | Next.js museum site and owner-only admin dashboard. |
| Database | `database/migrations/` | Plain PostgreSQL migrations (runs on Supabase or any Postgres). |
| Infrastructure | `infrastructure/` | systemd units, Docker files, deployment scripts. |
| Documentation | `docs/` | Architecture, setup, operations and recovery guides. |

Personal photographs and Instagram exports are **never** committed. Run
`scripts/install-hooks.sh` once after cloning; CI enforces the same rule.

Start with [`docs/SETUP.md`](docs/SETUP.md).
