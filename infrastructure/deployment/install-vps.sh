#!/usr/bin/env bash
# Install or update the SAME.FACE.EVERYDAY archive engine on a fresh Ubuntu 24.04 VPS.
# Safe to run again: every step is idempotent. Run as root:
#
#   curl -fsSL https://raw.githubusercontent.com/thasan05/same-face-everyday-c/main/infrastructure/deployment/install-vps.sh | sudo bash
#   (or copy the file to the server and run: sudo bash install-vps.sh)
#
# Afterwards: edit /etc/sfe/sfe.env, put the Drive key in /etc/sfe/secrets/, then run
#   sudo -u sfe /opt/sfe/services/archive-engine/.venv/bin/sfe db migrate   (with the owner URL, see SETUP.md)
#   sudo systemctl enable --now sfe-worker sfe-collect.timer sfe-health.timer sfe-backup.timer
set -euo pipefail

REPO="${SFE_REPO:-https://github.com/thasan05/same-face-everyday-c.git}"
BRANCH="${SFE_BRANCH:-main}"
APP=/opt/sfe
PG_MAJOR="${SFE_PG_CLIENT:-17}"   # must be >= the Supabase Postgres version for pg_dump

[ "$(id -u)" = 0 ] || { echo "Run as root (sudo)." >&2; exit 1; }

echo "==> System packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq --no-install-recommends ca-certificates curl git ffmpeg age unattended-upgrades gnupg lsb-release >/dev/null
# PostgreSQL client from the official PGDG repository (pg_dump must match or exceed the server version)
if ! command -v "pg_dump" >/dev/null || ! pg_dump --version | grep -q " ${PG_MAJOR}\."; then
  install -d /usr/share/postgresql-common/pgdg
  curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc
  echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" \
    > /etc/apt/sources.list.d/pgdg.list
  apt-get update -qq
  apt-get install -y -qq --no-install-recommends "postgresql-client-${PG_MAJOR}" >/dev/null
fi
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null || true

echo "==> Service user and folders"
id sfe >/dev/null 2>&1 || useradd --system --home /var/lib/sfe --shell /usr/sbin/nologin sfe
install -d -o sfe -g sfe -m 0750 /var/lib/sfe /var/lib/sfe/staging
install -d -o root -g sfe -m 0750 /etc/sfe /etc/sfe/secrets

echo "==> uv (Python package manager)"
# Installed system-wide (not in root's home) so the unprivileged service user can run it.
UV=/usr/local/bin/uv
if [ ! -x "$UV" ]; then
  curl -LsSf https://astral.sh/uv/install.sh | env UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1 sh >/dev/null
fi

echo "==> Code"
# All git operations run as the service user that owns the checkout (avoids "dubious ownership").
install -d -o sfe -g sfe -m 0755 "$APP"
if [ -d "$APP/.git" ]; then
  sudo -u sfe -H git -C "$APP" fetch -q origin "$BRANCH"
  sudo -u sfe -H git -C "$APP" checkout -q "$BRANCH"
  sudo -u sfe -H git -C "$APP" reset -q --hard "origin/$BRANCH"
else
  sudo -u sfe -H git clone -q --branch "$BRANCH" "$REPO" "$APP"
fi
# UV_SYSTEM_CERTS: use the operating system's trust store (kept current by unattended-upgrades).
sudo -u sfe -H env UV_SYSTEM_CERTS=1 UV_PYTHON_INSTALL_DIR=/var/lib/sfe/python \
  bash -c "cd $APP/services/archive-engine && $UV sync --frozen --no-dev -q"

echo "==> Configuration"
if [ ! -f /etc/sfe/sfe.env ]; then
  install -o root -g sfe -m 0640 "$APP/infrastructure/deployment/sfe.env.example" /etc/sfe/sfe.env
  echo "    Created /etc/sfe/sfe.env from the template: fill it in before starting the services."
fi

echo "==> systemd units"
install -m 0644 "$APP"/infrastructure/systemd/*.service "$APP"/infrastructure/systemd/*.timer /etc/systemd/system/
if [ -d /run/systemd/system ]; then
  systemctl daemon-reload
  if systemctl is-enabled -q sfe-worker 2>/dev/null; then
    systemctl restart sfe-worker
    echo "    Worker restarted."
  fi
else
  echo "    systemd is not running here (container?); units were installed but not loaded."
fi

echo
echo "Done. Next steps are in docs/SETUP.md (section: Server)."
