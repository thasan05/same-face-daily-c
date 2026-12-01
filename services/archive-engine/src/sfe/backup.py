"""Database backups, restore drills, disaster-recovery restore and originals mirroring.

Backups
  `sfe backup run` dumps the database (pg_dump custom format), records row counts, optionally
  proves the dump restores (into SFE_RESTORE_TEST_URL), encrypts it with `age` to the owner's
  PUBLIC key, uploads it to the private bucket and prunes old copies:
      keep every backup from the last 14 days, the newest per month for 24 months,
      and the newest per year forever.
  The age private key never lives on the server: a stolen server cannot read old backups.

Restore
  `sfe backup restore FILE --target URL` recreates the roles, restores the dump into an empty
  database and checks the row counts recorded at backup time.

Originals
  Originals live in the private bucket and the Instagram exports stay in Google Drive.
  `sfe backup mirror --dest DIR` keeps a third, offline copy of originals/ and exports/.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import logging
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import psycopg

from .db import jsonb

log = logging.getLogger(__name__)

COUNT_TABLES = ("photos", "source_records", "date_overrides", "chronology_warnings", "imports", "photo_assets",
                "face_analyses", "artifacts", "audit_logs", "project_settings")
ROLES_SQL = """
do $$ declare r text; begin
  foreach r in array array['sfe_worker', 'sfe_admin_web', 'sfe_public_web'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I nologin', r); end if;
  end loop;
end $$;
"""


def _bin(name: str) -> str:
    path = shutil.which(name)
    if not path:
        raise RuntimeError(f"{name} is not installed (see docs/DEPLOYMENT.md)")
    return path


def pg_env(url: str) -> tuple[str, dict[str, str]]:
    """Move the password out of the connection string into PGPASSWORD, so it never appears in the
    process list, logs or error messages."""
    params = psycopg.conninfo.conninfo_to_dict(url)
    password = params.pop("password", None)
    env = dict(os.environ)
    if password:
        env["PGPASSWORD"] = str(password)
    return psycopg.conninfo.make_conninfo(**params), env


def _run(cmd: list[str], url: str, timeout: int = 7200) -> None:
    safe_url, env = pg_env(url)
    proc = subprocess.run([*cmd, safe_url], env=env, capture_output=True, text=True, timeout=timeout)
    if proc.returncode != 0:
        raise RuntimeError(f"{Path(cmd[0]).name} failed: {proc.stderr.strip()[-2000:]}")


def row_counts(url: str) -> dict[str, int]:
    with psycopg.connect(url, autocommit=True) as c:
        return {t: c.execute(f"select count(*) from archive.{t}").fetchone()[0] for t in COUNT_TABLES}  # noqa: S608


def dump(url: str, dest: Path) -> None:
    _run([_bin("pg_dump"), "--format=custom", "--compress=6", "--no-owner", "--enable-row-security",
          "--schema=archive", "--schema=public_api", "--file", str(dest), "--dbname"], url)


def _with_db(url: str, name: str) -> str:
    return psycopg.conninfo.make_conninfo(url, dbname=name)


def restore(dump_path: Path, target_url: str, expected: dict[str, int] | None = None) -> dict:
    """Restore into an EMPTY database and compare row counts. Returns the counts found."""
    with psycopg.connect(target_url, autocommit=True) as c:
        existing = c.execute("select count(*) from information_schema.schemata where schema_name = 'archive'"
                             ).fetchone()[0]
        if existing:
            raise RuntimeError("target database already contains an archive schema; restore needs an empty database")
        c.execute(ROLES_SQL)
    _run([_bin("pg_restore"), "--no-owner", "--exit-on-error", str(dump_path), "--dbname"], target_url)
    found = row_counts(target_url)
    if expected is not None:
        diff = {t: (expected.get(t), found.get(t)) for t in COUNT_TABLES if expected.get(t) != found.get(t)}
        if diff:
            raise RuntimeError(f"restored row counts differ: {diff}")
    return found


def restore_drill(dump_path: Path, server_url: str, expected: dict[str, int]) -> dict:
    """Restore into a throw-away database on `server_url`'s server, verify, then drop it."""
    name = f"sfe_restore_drill_{dt.datetime.now(dt.UTC):%Y%m%d%H%M%S}"
    with psycopg.connect(server_url, autocommit=True) as c:
        c.execute(f'create database "{name}"')
    try:
        return restore(dump_path, _with_db(server_url, name), expected)
    finally:
        with psycopg.connect(server_url, autocommit=True) as c:
            c.execute(f'drop database if exists "{name}" with (force)')


def encrypt(src: Path, recipient: str) -> Path:
    out = src.with_suffix(src.suffix + ".age")
    subprocess.run([_bin("age"), "--encrypt", "--recipient", recipient, "--output", str(out), str(src)],
                   check=True, timeout=3600)
    return out


def _sha256(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as fh:
        while b := fh.read(1 << 20):
            h.update(b)
    return h.hexdigest()


def plan_prune(keys: list[str], now: dt.datetime) -> list[str]:
    """Return backup keys to delete under the retention policy."""
    stamped = []
    for k in keys:
        stem = Path(k).name.split(".")[0]  # sfe-20261201T031700Z
        try:
            stamped.append((dt.datetime.strptime(stem[4:], "%Y%m%dT%H%M%SZ").replace(tzinfo=dt.UTC), k))
        except ValueError:
            continue
    stamped.sort(reverse=True)
    keep: set[str] = set()
    months: set[str] = set()
    years: set[int] = set()
    for t, k in stamped:
        if now - t <= dt.timedelta(days=14):
            keep.add(k)
        if (now - t).days <= 731 and t.strftime("%Y-%m") not in months:
            months.add(t.strftime("%Y-%m"))
            keep.add(k)
        if t.year not in years:
            years.add(t.year)
            keep.add(k)
    return [k for _, k in stamped if k not in keep]


def run_backup(conn, settings, storage, *, drill: bool | None = None, now: dt.datetime | None = None) -> dict:
    now = now or dt.datetime.now(dt.UTC)
    url = os.environ.get("SFE_BACKUP_DATABASE_URL") or settings.require_db()
    row = conn.execute("insert into archive.backups (kind) values ('database') returning id").fetchone()
    bid = row["id"]
    try:
        workdir = settings.state_dir if Path(settings.state_dir).exists() else None
        with tempfile.TemporaryDirectory(prefix="sfe-backup-", dir=workdir) as td:
            raw = Path(td) / f"sfe-{now:%Y%m%dT%H%M%SZ}.dump"
            counts = row_counts(url)
            dump(url, raw)
            drill_url = os.environ.get("SFE_RESTORE_TEST_URL")
            # Restore drill on the 1st of each month (or when asked), before encryption.
            restore_result = None
            if drill_url and (drill or (drill is None and now.day == 1)):
                restore_result = restore_drill(raw, drill_url, counts)
            recipient = settings.backup_age_recipient
            final = encrypt(raw, recipient) if recipient else raw
            if not recipient:
                log.warning("SFE_BACKUP_AGE_RECIPIENT not set: backup stored UNENCRYPTED in the private bucket")
            key = f"backups/db/{now:%Y/%m}/{final.name}"
            storage.put_file("private", key, final, content_type="application/octet-stream")
            manifest = {"created_at": now.isoformat(), "row_counts": counts, "sha256": _sha256(final),
                        "encrypted": bool(recipient), "restore_drill": restore_result}
            storage.put_bytes("private", key + ".json", json.dumps(manifest, indent=1).encode(),
                              content_type="application/json")
            size = final.stat().st_size
        pruned = []
        for k in plan_prune([k for k, _ in storage.list("private", "backups/db/") if not k.endswith(".json")], now):
            storage.delete("private", k)
            storage.delete("private", k + ".json")
            pruned.append(k)
        conn.execute("""update archive.backups set status = 'succeeded', finished_at = now(), storage_key = %s,
                        bytes = %s, sha256 = %s, restore_tested_at = case when %s then now() end,
                        restore_result = %s where id = %s""",
                     (key, size, manifest["sha256"], restore_result is not None,
                      jsonb(restore_result) if restore_result else None, bid))
        return {"key": key, "bytes": size, "encrypted": bool(recipient), "row_counts": counts,
                "restore_drill": restore_result, "pruned": pruned}
    except Exception as e:
        conn.execute("update archive.backups set status = 'failed', finished_at = now(), error = %s where id = %s",
                     (f"{type(e).__name__}: {e}"[:4000], bid))
        raise


def mirror(storage, dest: Path, prefixes: tuple[str, ...] = ("originals/", "exports/")) -> dict:
    """Copy private originals/exports to a local folder (external disk, second server). Idempotent."""
    copied = verified = 0
    for prefix in prefixes:
        for key, size in storage.list("private", prefix):
            target = dest / key
            if target.exists() and target.stat().st_size == size:
                verified += 1
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            storage.download("private", key, target)
            if key.startswith("originals/"):
                expected = Path(key).stem
                if _sha256(target) != expected:
                    target.unlink()
                    raise RuntimeError(f"checksum mismatch for {key}")
            copied += 1
    return {"copied": copied, "already_present": verified}


# ── CLI ───────────────────────────────────────────────────────────────────────────
def _cmd_run(args) -> int:
    from .commands import _ctx
    ctx = _ctx("backup")
    print(json.dumps(run_backup(ctx.conn, ctx.settings, ctx.storage, drill=True if args.drill else None),
                     indent=2, default=str))
    return 0


def _cmd_restore(args) -> int:
    path = Path(args.file)
    if path.suffix == ".age":
        if not args.identity:
            raise SystemExit("encrypted backup: pass --identity /path/to/age-key.txt (the private key)")
        plain = path.with_suffix("")
        subprocess.run([_bin("age"), "--decrypt", "--identity", args.identity, "--output", str(plain), str(path)],
                       check=True)
        path = plain
    expected = None
    meta = Path(str(args.file) + ".json")
    if meta.exists():
        expected = json.loads(meta.read_text()).get("row_counts")
    found = restore(path, args.target, expected)
    print(json.dumps({"restored": str(path), "row_counts": found, "verified_against_backup": expected is not None},
                     indent=2))
    return 0


def _cmd_mirror(args) -> int:
    from . import storage as storage_mod
    from .config import Settings
    print(json.dumps(mirror(storage_mod.from_settings(Settings.from_env()), Path(args.dest)), indent=2))
    return 0


def register(sub: argparse._SubParsersAction) -> None:
    b = sub.add_parser("backup", help="Backups, restore and mirroring")
    bs = b.add_subparsers(dest="backup_command", required=True)
    r = bs.add_parser("run", help="Back up the database to the private bucket")
    r.add_argument("--drill", action="store_true", help="also prove the dump restores (needs SFE_RESTORE_TEST_URL)")
    r.set_defaults(func=_cmd_run)
    rs = bs.add_parser("restore", help="Restore a backup file into an EMPTY database")
    rs.add_argument("file")
    rs.add_argument("--target", required=True, help="connection URL of the empty target database")
    rs.add_argument("--identity", help="age private key file (for .age backups)")
    rs.set_defaults(func=_cmd_restore)
    m = bs.add_parser("mirror", help="Copy originals and exports to a local folder")
    m.add_argument("--dest", required=True)
    m.set_defaults(func=_cmd_mirror)
