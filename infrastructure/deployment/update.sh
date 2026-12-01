#!/usr/bin/env bash
# Update the archive engine to the latest code, apply database migrations, restart the worker.
#   sudo bash /opt/sfe/infrastructure/deployment/update.sh
# Migrations need the database OWNER connection (not the restricted worker login):
#   SFE_MIGRATE_DATABASE_URL in /etc/sfe/migrate.env  (root-only, mode 0600)
set -euo pipefail
APP=/opt/sfe
[ "$(id -u)" = 0 ] || { echo "Run as root (sudo)." >&2; exit 1; }

bash "$APP/infrastructure/deployment/install-vps.sh"

if [ -f /etc/sfe/migrate.env ]; then
  # shellcheck disable=SC1091
  set -a; . /etc/sfe/migrate.env; set +a
  SFE_DATABASE_URL="$SFE_MIGRATE_DATABASE_URL" "$APP/services/archive-engine/.venv/bin/sfe" db migrate
else
  echo "Skipping migrations: /etc/sfe/migrate.env not found (see docs/DEPLOYMENT.md)."
fi
systemctl restart sfe-worker || true
systemctl --no-pager --lines=0 status sfe-worker || true
