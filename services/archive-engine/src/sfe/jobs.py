"""Postgres-backed job queue.

- enqueue() de-duplicates on `dedupe_key` while a job is queued/running.
- claim() uses FOR UPDATE SKIP LOCKED; expired leases (crashed worker) are reclaimed.
- failures back off exponentially; after max_attempts the job is "dead" and shows in admin.
- inserts fire NOTIFY sfe_jobs, so a listening worker starts within a second.
"""
from __future__ import annotations

import datetime as dt
import logging
import select
import time
import traceback
from collections.abc import Callable
from dataclasses import dataclass

import psycopg

from .db import jsonb

log = logging.getLogger(__name__)

Handler = Callable[["JobContext", dict], dict | None]
HANDLERS: dict[str, Handler] = {}


def handler(kind: str):
    def deco(fn: Handler) -> Handler:
        HANDLERS[kind] = fn
        return fn
    return deco


@dataclass
class JobContext:
    conn: psycopg.Connection
    settings: object
    storage: object
    job_id: int | None = None


def enqueue(conn: psycopg.Connection, kind: str, payload: dict | None = None, *, dedupe_key: str | None = None,
            priority: int = 100, run_after: dt.datetime | None = None, max_attempts: int = 5,
            created_by: str = "worker") -> int | None:
    row = conn.execute("""
        insert into archive.processing_jobs (kind, payload, dedupe_key, priority, run_after, max_attempts, created_by)
        values (%s, %s, %s, %s, coalesce(%s, now()), %s, %s)
        on conflict (dedupe_key) where dedupe_key is not null and status in ('queued', 'running') do nothing
        returning id
    """, (kind, jsonb(payload or {}), dedupe_key, priority, run_after, max_attempts, created_by)).fetchone()
    return row["id"] if row else None


def claim(conn: psycopg.Connection, worker: str, lease_seconds: int = 900,
          kinds: list[str] | None = None) -> dict | None:
    with conn.transaction():
        return conn.execute("""
            update archive.processing_jobs j
               set status = 'running', attempts = j.attempts + 1, locked_by = %s,
                   locked_until = now() + make_interval(secs => %s), started_at = now()
             where j.id = (
                select id from archive.processing_jobs
                 where ((status = 'queued' and run_after <= now())
                        or (status = 'running' and locked_until < now()))
                   and (%s::text[] is null or kind = any(%s::text[]))
                 order by priority, run_after, id
                 for update skip locked
                 limit 1)
            returning j.*
        """, (worker, lease_seconds, kinds, kinds)).fetchone()


def complete(conn: psycopg.Connection, job_id: int, result: dict | None) -> None:
    with conn.transaction():
        conn.execute("""update archive.processing_jobs set status = 'succeeded', result = %s, finished_at = now(),
                        locked_by = null, locked_until = null, last_error = null where id = %s""",
                     (jsonb(result or {}), job_id))


def fail(conn: psycopg.Connection, job: dict, error: str) -> str:
    dead = job["attempts"] >= job["max_attempts"]
    backoff = min(3600, 30 * 2 ** (job["attempts"] - 1))
    with conn.transaction():
        conn.execute("""update archive.processing_jobs
                           set status = %s, last_error = %s, locked_by = null, locked_until = null,
                               run_after = now() + make_interval(secs => %s), finished_at = now()
                         where id = %s""",
                     ("dead" if dead else "queued", error[-8000:], backoff, job["id"]))
    return "dead" if dead else "queued"


def heartbeat(conn: psycopg.Connection, worker: str, version: str, info: dict | None = None) -> None:
    with conn.transaction():
        conn.execute("""insert into archive.worker_heartbeats (worker, last_seen, version, info)
                        values (%s, now(), %s, %s)
                        on conflict (worker) do update set last_seen = now(), version = excluded.version,
                                                           info = excluded.info""",
                     (worker, version, jsonb(info or {})))


def run_one(ctx: JobContext, worker: str, kinds: list[str] | None = None) -> dict | None:
    job = claim(ctx.conn, worker, kinds=kinds)
    if not job:
        return None
    fn = HANDLERS.get(job["kind"])
    log.info("job start", extra={"fields": {"job": job["id"], "kind": job["kind"], "attempt": job["attempts"]}})
    try:
        if fn is None:
            raise RuntimeError(f"no handler for job kind {job['kind']!r}")
        ctx.job_id = job["id"]
        with ctx.conn.transaction():
            result = fn(ctx, job["payload"] or {})
        complete(ctx.conn, job["id"], result)
        log.info("job done", extra={"fields": {"job": job["id"], "kind": job["kind"]}})
        job["status"] = "succeeded"
    except Exception as e:  # noqa: BLE001 — every failure is recorded on the job
        if ctx.conn.info.transaction_status != psycopg.pq.TransactionStatus.IDLE:
            ctx.conn.rollback()
        err = f"{type(e).__name__}: {e}\n{traceback.format_exc(limit=8)}"
        job["status"] = fail(ctx.conn, job, err)
        log.error("job failed", extra={"fields": {"job": job["id"], "kind": job["kind"], "error": str(e),
                                                  "next": job["status"]}})
    return job


def drain(ctx: JobContext, worker: str, max_jobs: int | None = None, kinds: list[str] | None = None,
          deadline: float | None = None) -> int:
    """Run queued jobs until none are due, max_jobs is reached, or time.monotonic() passes deadline."""
    n = 0
    while max_jobs is None or n < max_jobs:
        if deadline is not None and time.monotonic() >= deadline:
            break
        if run_one(ctx, worker, kinds) is None:
            break
        n += 1
    return n


def listen_forever(ctx: JobContext, listen_conn: psycopg.Connection, worker: str, version: str,
                   idle_timeout: float = 60.0) -> None:  # pragma: no cover - exercised in deployment
    listen_conn.execute("listen sfe_jobs")
    while True:
        heartbeat(ctx.conn, worker, version)
        drain(ctx, worker)
        ready = select.select([listen_conn.fileno()], [], [], idle_timeout)
        if ready[0]:
            for _ in listen_conn.notifies(timeout=0):
                pass
        time.sleep(0.2)
