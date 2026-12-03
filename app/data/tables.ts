import { column as c, table } from "remix/data-table"

// Table descriptions for remix/data-table. They drive typed queries and value encoding; they do not create the
// tables (initDb in app/lib/db.ts does). Better Auth owns user/session/account/verification, so those stay
// outside data-table: its camelCase columns and the reserved word "user" are cheapest to leave as plain SQL.

export const runs = table({
  name: "runs",
  columns: {
    id: c.text(),
    user_id: c.text(),
    kind: c.text(),
    prompt: c.text(),
    plan: c.json().nullable(),
    state: c.json().nullable(),
    status: c.text(),
    result: c.json().nullable(),
    approval: c.json().nullable(),
    created_at: c.timestamp(),
    updated_at: c.timestamp(),
  },
})

export const signupAttempts = table({
  name: "signup_attempts",
  columns: {
    id: c.integer(),
    ip: c.text(),
    created_at: c.timestamp(),
  },
})

export const discordLinkCodes = table({
  name: "discord_link_codes",
  primaryKey: "code",
  columns: {
    code: c.text(),
    guild_id: c.text(),
    discord_user_id: c.text(),
    expires_at: c.timestamp(),
    created_at: c.timestamp(),
  },
})

export const discordConnections = table({
  name: "discord_connections",
  primaryKey: "user_id",
  columns: {
    user_id: c.text(),
    guild_id: c.text(),
    guild_name: c.text().nullable(),
    linked_by: c.text().nullable(),
    created_at: c.timestamp(),
  },
})

export const goalKv = table({
  name: "goal_kv",
  primaryKey: "key",
  columns: {
    key: c.text(),
    value: c.json(),
    expires_at: c.timestamp().nullable(),
    updated_at: c.timestamp(),
  },
})
