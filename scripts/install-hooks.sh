#!/usr/bin/env bash
# Installs a git pre-commit hook that blocks photos, exports and secrets.
set -euo pipefail
root="$(git rev-parse --show-toplevel)"
hook="$root/.git/hooks/pre-commit"
cat > "$hook" <<'EOF'
#!/usr/bin/env bash
files=$(git diff --cached --name-only --diff-filter=ACM)
[ -z "$files" ] && exit 0
exec python3 scripts/check_forbidden_files.py $files
EOF
chmod +x "$hook"
echo "pre-commit hook installed at $hook"
