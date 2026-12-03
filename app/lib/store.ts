import { sql } from "remix/data-table"

import { goalKv } from "../data/tables.ts"
import { db, select } from "./db.ts"

// Postgres-backed key/value store: box ids, web-search tab ids, and other
// small per-run values with optional TTL.

export async function kvGet<T = unknown>(key: string): Promise<T | null> {
  const rows = await select<{ value: T }>(sql`
    SELECT value FROM goal_kv
    WHERE key = ${key} AND (expires_at IS NULL OR expires_at > now())
  `)
  return rows[0]?.value ?? null
}

export async function kvSet(key: string, value: unknown, opts?: { ex?: number }) {
  const expiresAt = opts?.ex ? new Date(Date.now() + opts.ex * 1000) : null
  await db.exec(sql`
    INSERT INTO goal_kv (key, value, expires_at, updated_at)
    VALUES (${key}, ${JSON.stringify(value)}::jsonb, ${expiresAt}, now())
    ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at, updated_at = now()
  `)
}

export async function kvDel(key: string) {
  await db.deleteMany(goalKv, { where: { key } })
}

export async function ping() {
  await db.exec(sql`SELECT 1`)
}
