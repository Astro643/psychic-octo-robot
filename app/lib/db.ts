import { createHmac } from "node:crypto"
import { Pool } from "pg"
import { and, inList, or, sql } from "remix/data-table"
import { createPostgresDatabase } from "remix/data-table/postgres"

import { discordConnections, discordLinkCodes, runs, signupAttempts } from "../data/tables.ts"
import { TRIAL_DAYS } from "./tier.ts"

// Prisma Postgres' pooled connection (pooled.db.prisma.io) is PgBouncer in transaction mode, so session state
// such as prepared statements does not carry over between queries (pg only prepares when a query is named, and
// none are). The pooled plan limit is small on the Free tier (10 connections). One pool now serves data-table
// and Better Auth, so DB_POOL_MAX defaults to 6. Raise it on a bigger plan.
export const DB_POOL_MAX = Math.floor(Number(process.env.DB_POOL_MAX)) > 0 ? Math.floor(Number(process.env.DB_POOL_MAX)) : 6

export const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: DB_POOL_MAX, idleTimeoutMillis: 20_000 })
// An idle client that the server drops would otherwise surface as an unhandled 'error' event and kill the process.
pool.on("error", (error) => console.error("[db] idle client error:", error))

// data-table owns tables, CRUD and transactions; raw SQL stays for what the query builder does not express (now()
// arithmetic, ON CONFLICT, RETURNING on deletes, idempotent DDL). Migrations (db.migrate) are deliberately not
// used: the runner holds a session-level advisory lock, which PgBouncer's transaction pooling cannot keep on one
// backend, so initDb below stays idempotent DDL instead.
export const db = createPostgresDatabase(pool)

type SqlStatement = ReturnType<typeof sql>

// Rows from a raw statement. db.exec() hands back what the driver produced, so read `rows` defensively.
export async function select<T = Record<string, unknown>>(statement: SqlStatement | string): Promise<T[]> {
  const result = (await db.exec(statement as SqlStatement)) as { rows?: T[] }
  return result.rows ?? []
}

// Tiny helper for json columns: callers pass `unknown` (plans, run state), the column type wants a JSON value.
const asJson = (value: unknown) => value as never

const DDL = [
  `    CREATE TABLE IF NOT EXISTS runs (
      id text PRIMARY KEY,
      user_id text NOT NULL,
      kind text NOT NULL DEFAULT 'agent',
      prompt text NOT NULL,
      plan jsonb,
      state jsonb,
      status text NOT NULL DEFAULT 'processing',
      result jsonb,
      approval jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `,
  `CREATE INDEX IF NOT EXISTS runs_user_status ON runs (user_id, status)`,
  `    CREATE TABLE IF NOT EXISTS "user" (
      id text PRIMARY KEY,
      name text NOT NULL,
      email text NOT NULL UNIQUE,
      "emailVerified" boolean NOT NULL DEFAULT false,
      image text,
      plan text,
      "trialUsed" boolean NOT NULL DEFAULT false,
      "trialEndsAt" timestamptz,
      "onboardedAt" timestamptz,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    )
  `,
  // Added after launch: existing databases get the column here, new ones from the CREATE above.
  `ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "onboardedAt" timestamptz`,
  `    CREATE TABLE IF NOT EXISTS "session" (
      id text PRIMARY KEY,
      "expiresAt" timestamptz NOT NULL,
      token text NOT NULL UNIQUE,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now(),
      "ipAddress" text,
      "userAgent" text,
      "userId" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE
    )
  `,
  `    CREATE TABLE IF NOT EXISTS "account" (
      id text PRIMARY KEY,
      "accountId" text NOT NULL,
      "providerId" text NOT NULL,
      "userId" text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
      "accessToken" text,
      "refreshToken" text,
      "idToken" text,
      "accessTokenExpiresAt" timestamptz,
      "refreshTokenExpiresAt" timestamptz,
      scope text,
      password text,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    )
  `,
  `    CREATE TABLE IF NOT EXISTS goal_kv (
      key text PRIMARY KEY,
      value jsonb NOT NULL,
      expires_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `,
  `    CREATE TABLE IF NOT EXISTS "verification" (
      id text PRIMARY KEY,
      identifier text NOT NULL,
      value text NOT NULL,
      "expiresAt" timestamptz NOT NULL,
      "createdAt" timestamptz NOT NULL DEFAULT now(),
      "updatedAt" timestamptz NOT NULL DEFAULT now()
    )
  `,
  `    CREATE TABLE IF NOT EXISTS signup_attempts (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      ip text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `,
  `CREATE INDEX IF NOT EXISTS signup_attempts_ip_time ON signup_attempts (ip, created_at)`,
  `    CREATE TABLE IF NOT EXISTS discord_link_codes (
      code text PRIMARY KEY,
      guild_id text NOT NULL,
      discord_user_id text NOT NULL,
      expires_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `,
  `    CREATE TABLE IF NOT EXISTS sandbox_usage (
      user_id text NOT NULL,
      day date NOT NULL DEFAULT current_date,
      seconds integer NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, day)
    )
  `,
  `    CREATE TABLE IF NOT EXISTS discord_connections (
      user_id text PRIMARY KEY,
      guild_id text NOT NULL UNIQUE,
      guild_name text,
      linked_by text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `,
  `    CREATE TABLE IF NOT EXISTS schedules (
      id text PRIMARY KEY,
      user_id text NOT NULL,
      prompt text NOT NULL,
      kind text NOT NULL,
      run_at text NOT NULL,
      weekday smallint,
      tz text NOT NULL DEFAULT 'UTC',
      next_run_at timestamptz NOT NULL,
      last_run_at timestamptz,
      enabled boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `,
  `CREATE INDEX IF NOT EXISTS schedules_due ON schedules (enabled, next_run_at)`,
]

export async function initDb() {
  for (const statement of DDL) await db.exec(statement)
}

const SIGNUP_IP_LIMIT = 3

// Only a keyed hash of the IP is stored, never the address itself.
const ipKey = (ip: string) =>
  createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "dev-only-insecure-secret-do-not-use-in-prod")
    .update(ip)
    .digest("hex")

export async function signupIpAllowed(ip: string) {
  const rows = await select<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM signup_attempts
    WHERE ip = ${ipKey(ip)} AND created_at > now() - interval '24 hours'
  `)
  return (rows[0]?.n ?? 0) < SIGNUP_IP_LIMIT
}

export async function recordSignupIp(ip: string) {
  await db.create(signupAttempts, { ip: ipKey(ip) })
}

export async function getPlanInfo(id: string) {
  const rows = await select<{ plan: string | null; trialEndsAt: string | Date | null }>(
    sql`SELECT plan, "trialEndsAt" FROM "user" WHERE id = ${id}`,
  )
  return rows[0] ?? null
}

// Sets the user's plan. Claiming trial latches trialUsed and starts the 30-day
// clock; free clears the trial clock. Returns false when trial was already used.
export async function setUserPlan(userId: string, plan: "trial" | "free") {
  if (plan === "trial") {
    const rows = await select(sql`
      UPDATE "user"
      SET plan = 'trial', "trialUsed" = true, "trialEndsAt" = now() + make_interval(days => ${TRIAL_DAYS}), "updatedAt" = now()
      WHERE id = ${userId} AND "trialUsed" = false
      RETURNING id
    `)
    return rows.length > 0
  }
  await db.exec(sql`
    UPDATE "user" SET plan = 'free', "trialEndsAt" = NULL, "updatedAt" = now() WHERE id = ${userId}
  `)
  return true
}

// Hourly sweep: expired trials lose their plan and must choose again
// (trial stays grayed out via trialUsed).
export async function expireTrials() {
  await db.exec(sql`
    UPDATE "user" SET plan = NULL, "updatedAt" = now()
    WHERE plan = 'trial' AND "trialEndsAt" IS NOT NULL AND "trialEndsAt" < now()
  `)
}

/**
 * Deletes data that has outlived its purpose: expired sessions and verification rows, signup-limiter rows older than 24 hours, and finished runs older than 30 days (the retention the privacy policy states).
 * Runs that are still processing or awaiting approval are never touched.
 */
export async function purgeStale() {
  await db.exec(sql`DELETE FROM "session" WHERE "expiresAt" < now()`)
  await db.exec(sql`DELETE FROM "verification" WHERE "expiresAt" < now()`)
  await db.exec(sql`DELETE FROM signup_attempts WHERE created_at < now() - interval '24 hours'`)
  await db.exec(sql`DELETE FROM discord_link_codes WHERE expires_at < now()`)
  await db.exec(sql`DELETE FROM sandbox_usage WHERE day < current_date - 7`)
  await db.exec(sql`
    DELETE FROM runs
    WHERE status NOT IN ('processing', 'awaiting_approval')
      AND updated_at < now() - interval '30 days'
  `)
}

export interface RunRow {
  id: string
  user_id: string
  kind: string
  prompt: string
  plan: unknown
  state: unknown
  status: string
  result: unknown
  approval: unknown
  created_at?: Date
  updated_at?: Date
}

const ACTIVE_STATUSES = ["processing", "awaiting_approval"]

export async function createRun(id: string, userId: string, kind: string, prompt: string, plan: unknown) {
  await db.create(runs, { id, user_id: userId, kind, prompt, plan: asJson(plan ?? null) })
}

export async function getRun(id: string) {
  return ((await db.find(runs, id)) as unknown as RunRow | null) ?? null
}

// Selects the one column: the runner checks this between steps, so it must not drag run state along.
export async function getRunStatus(id: string) {
  const row = await db.query(runs).where({ id }).select({ status: runs.status }).first()
  return row?.status ?? null
}

export async function listResumableRuns() {
  return (await db.findMany(runs, { where: inList(runs.status, ACTIVE_STATUSES) })) as unknown as RunRow[]
}

// updateMany rather than update: update() throws when the row is gone, and a run purged mid-flight should not
// crash the runner.
export async function saveRunState(id: string, state: unknown) {
  await db.updateMany(runs, { state: asJson(state), updated_at: new Date() }, { where: { id } })
}

// A cancelled run stays cancelled: a late "completed", "failed" or "processing" write from the runner (it may be
// mid-step when the person cancels) must not undo the cancel. Only another "cancelled" is allowed through.
export async function setRunStatus(id: string, status: string, result?: unknown) {
  if (result === undefined) {
    await db.exec(sql`
      UPDATE runs SET status = ${status}, updated_at = now()
      WHERE id = ${id} AND (status <> 'cancelled' OR ${status} = 'cancelled')
    `)
  } else {
    await db.exec(sql`
      UPDATE runs SET status = ${status}, result = ${JSON.stringify(result)}::jsonb, updated_at = now()
      WHERE id = ${id} AND (status <> 'cancelled' OR ${status} = 'cancelled')
    `)
  }
}

export async function setRunApproval(id: string, approval: unknown) {
  await db.updateMany(runs, { approval: asJson(approval ?? null), updated_at: new Date() }, { where: { id } })
}

export async function requestRunCancel(id: string) {
  const result = await db.updateMany(
    runs,
    { status: "cancelled", updated_at: new Date() },
    { where: and({ id }, inList(runs.status, ACTIVE_STATUSES)) },
  )
  return result.affectedRows > 0
}

// Records the person's decision on the pending approval in one statement, and only if that exact approval is still
// waiting and undecided. Two quick clicks (approve, then reject) cannot both land and flip the decision.
export async function decideRunApproval(id: string, token: string, approved: boolean) {
  const rows = await select(sql`
    UPDATE runs
    SET approval = approval || jsonb_build_object('decision', ${approved ? "approved" : "rejected"}::text), updated_at = now()
    WHERE id = ${id}
      AND status = 'awaiting_approval'
      AND approval ->> 'token' = ${token}
      AND approval ->> 'decision' IS NULL
    RETURNING id
  `)
  return rows.length > 0
}

// Creates a run unless the person already started `limit` runs in the last 24 hours. The count and the insert
// happen under one per-person lock, so a burst of parallel requests cannot all pass the check.
export async function createRunWithinLimit(
  id: string,
  userId: string,
  kind: string,
  prompt: string,
  plan: unknown,
  limit: number,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    await tx.exec(sql`SELECT pg_advisory_xact_lock(hashtext(${"runs:" + userId}))`)
    const counted = (await tx.exec(sql`
      SELECT count(*)::int AS n FROM runs WHERE user_id = ${userId} AND created_at > now() - interval '24 hours'
    `)) as { rows?: { n: number }[] }
    if ((counted.rows?.[0]?.n ?? 0) >= limit) return false
    await tx.create(runs, { id, user_id: userId, kind, prompt, plan: asJson(plan ?? null) })
    return true
  })
}

// ---- Onboarding and personal data -----------------------------------------------------------------------------

// A failed lookup counts as "done": a database hiccup must never trap someone in the welcome guide.
export async function isOnboarded(userId: string): Promise<boolean> {
  try {
    const rows = await select<{ done: boolean }>(
      sql`SELECT ("onboardedAt" IS NOT NULL) AS done FROM "user" WHERE id = ${userId}`,
    )
    return rows.length === 0 ? true : rows[0].done
  } catch {
    return true
  }
}

export async function markOnboarded(userId: string) {
  await db.exec(sql`UPDATE "user" SET "onboardedAt" = COALESCE("onboardedAt", now()) WHERE id = ${userId}`)
}

export async function countRunsFor(userId: string): Promise<number> {
  const rows = await select<{ n: number }>(sql`SELECT count(*)::int AS n FROM runs WHERE user_id = ${userId}`)
  return rows[0]?.n ?? 0
}

export async function activeRunIdsFor(userId: string): Promise<string[]> {
  const rows = await select<{ id: string }>(
    sql`SELECT id FROM runs WHERE user_id = ${userId} AND status IN ('processing', 'awaiting_approval')`,
  )
  return rows.map((row) => row.id)
}

// Deletes the person's run history (prompts, plans, step logs and results). Runs that are still going are kept
// unless the caller has already cancelled them. Returns how many rows went.
export async function deleteFinishedRunsFor(userId: string): Promise<number> {
  const rows = await select<{ id: string }>(sql`
    DELETE FROM runs
    WHERE user_id = ${userId} AND status NOT IN ('processing', 'awaiting_approval')
    RETURNING id
  `)
  return rows.length
}

export interface PersonalExport {
  account: Record<string, unknown> | null
  discord: Record<string, unknown> | null
  schedules: Record<string, unknown>[]
  runs: Record<string, unknown>[]
}

// Everything stored about one person that they could reasonably ask for. Run state (the raw model conversation) is
// left out; the plan, steps and result are what the person saw.
export async function exportPersonalData(userId: string): Promise<PersonalExport> {
  const account = await select(sql`
    SELECT id, email, name, "emailVerified", plan, "trialUsed", "trialEndsAt", "onboardedAt", "createdAt"
    FROM "user" WHERE id = ${userId}
  `)
  const discord = await select(sql`
    SELECT guild_id, guild_name, linked_by, created_at FROM discord_connections WHERE user_id = ${userId}
  `)
  const schedules = await select(sql`
    SELECT id, prompt, kind, run_at, weekday, tz, next_run_at, last_run_at, created_at
    FROM schedules WHERE user_id = ${userId} ORDER BY created_at DESC
  `)
  const runRows = await select(sql`
    SELECT id, kind, status, prompt, plan, result, created_at, updated_at
    FROM runs WHERE user_id = ${userId} ORDER BY created_at DESC LIMIT 1000
  `)
  return { account: account[0] ?? null, discord: discord[0] ?? null, schedules, runs: runRows }
}

// Removes the account and everything keyed to it, in one transaction. Sessions and linked login accounts go with
// the user row (ON DELETE CASCADE). Anything still running must be cancelled first (see account-data.ts).
export async function deleteAccountData(userId: string, email: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.exec(sql`DELETE FROM runs WHERE user_id = ${userId}`)
    await tx.exec(sql`DELETE FROM discord_connections WHERE user_id = ${userId}`)
    await tx.exec(sql`DELETE FROM schedules WHERE user_id = ${userId}`)
    await tx.exec(sql`DELETE FROM sandbox_usage WHERE user_id = ${userId}`)
    // Email-verification and password-reset tokens: keyed by the address or carrying the user id.
    await tx.exec(sql`DELETE FROM verification WHERE identifier = ${email} OR value = ${userId}`)
    await tx.exec(sql`DELETE FROM "user" WHERE id = ${userId}`)
  })
}

// ---- Discord server linking -------------------------------------------------------------------------------

// The id runs started with the operator's bearer API key are stored under.
export const OPERATOR_USER_ID = "agent-api"

export interface DiscordConnection {
  user_id: string
  guild_id: string
  guild_name: string | null
}

export async function deleteLinkCodesFor(guildId: string, discordUserId: string) {
  await db.deleteMany(discordLinkCodes, { where: { guild_id: guildId, discord_user_id: discordUserId } })
}

// Returns false when the code already exists, so the caller can draw another one.
export async function insertLinkCode(code: string, guildId: string, discordUserId: string, ttlMinutes: number) {
  const rows = await select(sql`
    INSERT INTO discord_link_codes (code, guild_id, discord_user_id, expires_at)
    VALUES (${code}, ${guildId}, ${discordUserId}, now() + make_interval(mins => ${ttlMinutes}))
    ON CONFLICT (code) DO NOTHING
    RETURNING code
  `)
  return rows.length > 0
}

export async function peekLinkCode(code: string) {
  const rows = await select<{ guild_id: string; discord_user_id: string }>(sql`
    SELECT guild_id, discord_user_id FROM discord_link_codes WHERE code = ${code} AND expires_at > now()
  `)
  return rows[0] ?? null
}

// Single use: the row is deleted as it is read, so two requests can never both redeem one code.
export async function consumeLinkCode(code: string) {
  const rows = await select<{ guild_id: string; discord_user_id: string }>(sql`
    DELETE FROM discord_link_codes WHERE code = ${code} AND expires_at > now() RETURNING guild_id, discord_user_id
  `)
  return rows[0] ?? null
}

// One server per account, one account per server. Linking a server that another account held moves it: running
// /link there needs Manage Server, which is the proof of ownership. The delete and the insert are one transaction,
// so a failed insert can no longer leave an account with its old link gone and no new one.
export async function saveDiscordConnection(userId: string, guildId: string, guildName: string, linkedBy: string) {
  await db.transaction(async (tx) => {
    await tx.deleteMany(discordConnections, { where: or({ guild_id: guildId }, { user_id: userId }) })
    await tx.create(discordConnections, { user_id: userId, guild_id: guildId, guild_name: guildName, linked_by: linkedBy })
  })
}

export async function getDiscordConnection(userId: string): Promise<DiscordConnection | null> {
  const row = await db.findOne(discordConnections, { where: { user_id: userId } })
  return row ? { user_id: row.user_id, guild_id: row.guild_id, guild_name: row.guild_name } : null
}

export async function deleteDiscordConnection(userId: string) {
  await db.deleteMany(discordConnections, { where: { user_id: userId } })
}

// The server a user's runs may act on: the one they linked, or the operator's own for the bearer API key.
export async function discordLinkFor(userId: string): Promise<{ guild_id: string; guild_name: string | null } | null> {
  if (userId === OPERATOR_USER_ID) {
    const guildId = process.env.DISCORD_GUILD_ID
    return guildId ? { guild_id: guildId, guild_name: null } : null
  }
  return getDiscordConnection(userId)
}

// ---- Scheduled runs -----------------------------------------------------------------------------------------

export interface ScheduleRow {
  id: string;
  user_id: string;
  prompt: string;
  kind: string;
  run_at: string;
  weekday: number | null;
  tz: string;
  next_run_at: string | Date;
  last_run_at: string | Date | null;
  enabled: boolean;
  created_at: string | Date;
}

export async function createSchedule(
  id: string,
  userId: string,
  prompt: string,
  spec: { kind: string; runAt: string; weekday?: number },
  tz: string,
  nextRunAt: Date,
) {
  await db.exec(sql`
    INSERT INTO schedules (id, user_id, prompt, kind, run_at, weekday, tz, next_run_at)
    VALUES (${id}, ${userId}, ${prompt}, ${spec.kind}, ${spec.runAt}, ${spec.weekday ?? null}, ${tz}, ${nextRunAt.toISOString()})
  `)
}

export async function listSchedulesFor(userId: string): Promise<ScheduleRow[]> {
  return select(sql`
    SELECT id, user_id, prompt, kind, run_at, weekday, tz, next_run_at, last_run_at, enabled, created_at
    FROM schedules WHERE user_id = ${userId} AND enabled ORDER BY next_run_at LIMIT 50
  `) as Promise<ScheduleRow[]>
}

export async function countSchedulesFor(userId: string): Promise<number> {
  const rows = await select<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM schedules WHERE user_id = ${userId} AND enabled`,
  )
  return rows[0]?.n ?? 0
}

export async function deleteSchedule(id: string, userId: string) {
  await db.exec(sql`DELETE FROM schedules WHERE id = ${id} AND user_id = ${userId}`)
}

// Schedules whose fire time has arrived. The caller claims each row before running it.
export async function dueSchedules(limit = 20): Promise<ScheduleRow[]> {
  return select(sql`
    SELECT id, user_id, prompt, kind, run_at, weekday, tz, next_run_at, last_run_at, enabled, created_at
    FROM schedules WHERE enabled AND next_run_at <= now() ORDER BY next_run_at LIMIT ${limit}
  `) as Promise<ScheduleRow[]>
}

// Atomic claim: only the first sweeper to move next_run_at forward gets the row back,
// so two app instances can never fire the same schedule twice.
export async function claimSchedule(id: string, expectedNextRunAt: string | Date, newNextRunAt: Date) {
  const rows = await select(sql`
    UPDATE schedules
    SET next_run_at = ${newNextRunAt.toISOString()}, last_run_at = now()
    WHERE id = ${id} AND enabled AND next_run_at = ${expectedNextRunAt}
    RETURNING id
  `)
  return rows.length > 0
}

// ---- Shared-sandbox usage (per person, per day) ----------------------------------------------------------------

export async function sandboxSecondsToday(userId: string) {
  const rows = await select<{ seconds: number }>(
    sql`SELECT seconds FROM sandbox_usage WHERE user_id = ${userId} AND day = current_date`,
  )
  return rows[0]?.seconds ?? 0
}

export async function addSandboxSeconds(userId: string, seconds: number) {
  await db.exec(sql`
    INSERT INTO sandbox_usage (user_id, day, seconds) VALUES (${userId}, current_date, ${Math.max(0, Math.floor(seconds))})
    ON CONFLICT (user_id, day) DO UPDATE SET seconds = sandbox_usage.seconds + EXCLUDED.seconds
  `)
}

