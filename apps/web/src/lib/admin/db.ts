import "server-only";

import { Pool, type PoolClient, type QueryResultRow } from "pg";

/**
 * Admin database access through the restricted `sfe_admin_web` role (see database/migrations/0003).
 * That role can read the archive, record corrections, change visibility, resolve warnings,
 * request jobs and edit settings. It cannot delete anything or touch originals.
 */
let pool: Pool | null = null;

function getPool(): Pool {
  if (!pool) {
    const url = process.env.ADMIN_DATABASE_URL;
    if (!url) throw new Error("ADMIN_DATABASE_URL is not set");
    // Hosted Postgres often signs its certificate with its own CA (Supabase does): pass that CA in
    // ADMIN_DATABASE_CA (PEM text) so the connection is still fully verified.
    const ca = process.env.ADMIN_DATABASE_CA?.replace(/\\n/g, "\n");
    pool = new Pool({
      connectionString: ca ? url.replace(/([?&])sslmode=[^&]*&?/, "$1").replace(/[?&]$/, "") : url,
      ...(ca ? { ssl: { ca, rejectUnauthorized: true } } : {}),
      max: 4,
      idleTimeoutMillis: 10_000,
      application_name: "sfe-admin",
    });
  }
  return pool;
}

export async function q<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<T[]> {
  const res = await getPool().query<T>(sql, params);
  return res.rows;
}

export async function one<T extends QueryResultRow = QueryResultRow>(sql: string, params: unknown[] = []): Promise<T | null> {
  return (await q<T>(sql, params))[0] ?? null;
}

/** Run statements in one transaction, attributed to `actor` in the audit log. */
export async function tx<T>(actor: string, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    await client.query("select set_config('sfe.actor', $1, true)", [actor]);
    const out = await fn(client);
    await client.query("commit");
    return out;
  } catch (e) {
    await client.query("rollback");
    throw e;
  } finally {
    client.release();
  }
}

export async function enqueue(c: PoolClient, kind: string, payload: object = {}, dedupe?: string) {
  await c.query(
    `insert into archive.processing_jobs (kind, payload, dedupe_key, priority, created_by)
     values ($1, $2, $3, 50, current_user)
     on conflict (dedupe_key) where dedupe_key is not null and status in ('queued', 'running') do nothing`,
    [kind, JSON.stringify(payload), dedupe ?? null],
  );
}
