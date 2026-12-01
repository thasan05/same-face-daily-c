#!/usr/bin/env python3
"""Refuse to commit personal photographs, export archives or secrets.

Used as a git pre-commit hook (scripts/install-hooks.sh) and in CI.
With no arguments it checks every tracked file; with arguments it checks those paths.
Exit status 1 lists every offending path.
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ALLOWED_PREFIXES = (
    "services/archive-engine/tests/fixtures/synthetic/",
    "apps/web/public/",
)
FORBIDDEN_EXT = {
    ".zip", ".jpg", ".jpeg", ".heic", ".mp4", ".mov", ".avif", ".webp",
    ".dump", ".age", ".pem", ".p12",
}
FORBIDDEN_NAMES = re.compile(
    r"(^|/)(\.env(\..+)?|credentials.*\.json|token.*\.json|.*service[-_]?account.*\.json)$", re.I
)
ALLOWED_NAMES = re.compile(r"(^|/)\.env\.example$")
SECRET_PATTERNS = [
    re.compile(rb"-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    re.compile(rb'"type":\s*"service_account"'),
    re.compile(rb"\bAKIA[0-9A-Z]{16}\b"),
    re.compile(rb"\bsb_secret_[A-Za-z0-9_-]{20,}"),
    re.compile(rb"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}"),
]
MAX_BYTES = 2_000_000


def tracked_files() -> list[str]:
    out = subprocess.run(["git", "ls-files", "-z"], capture_output=True, check=True).stdout
    return [p for p in out.decode().split("\0") if p]


def problems_for(path: str) -> list[str]:
    p = Path(path)
    if not p.is_file():
        return []
    issues = []
    allowed_dir = path.startswith(ALLOWED_PREFIXES)
    if p.suffix.lower() in FORBIDDEN_EXT and not allowed_dir:
        issues.append(f"forbidden file type {p.suffix}")
    if FORBIDDEN_NAMES.search(path) and not ALLOWED_NAMES.search(path):
        issues.append("looks like a secrets file")
    size = p.stat().st_size
    if size > MAX_BYTES and not path.endswith(".onnx"):
        issues.append(f"file is {size} bytes (> {MAX_BYTES})")
    if size <= MAX_BYTES and path != "scripts/check_forbidden_files.py":
        data = p.read_bytes()
        for rx in SECRET_PATTERNS:
            if rx.search(data):
                issues.append(f"contains secret-like content ({rx.pattern[:30]!r}…)")
    return issues


def main(argv: list[str]) -> int:
    paths = argv or tracked_files()
    bad = {p: probs for p in paths if (probs := problems_for(p))}
    for p, probs in bad.items():
        print(f"BLOCKED {p}: {'; '.join(probs)}", file=sys.stderr)
    if bad:
        print("\nPersonal photos, exports and secrets must never be committed.", file=sys.stderr)
        return 1
    print(f"ok: {len(paths)} file(s) checked")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
