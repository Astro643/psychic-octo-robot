import * as http from "node:http"
import { createRequestListener } from "remix/node-fetch-server"

import { auth } from "./app/lib/auth.ts"
import { registerDiscordCommands } from "./app/lib/discord.ts"
import { assertMailConfigured } from "./app/lib/mail.ts"
import { expireTrials, initDb, pool, purgeStale } from "./app/lib/db.ts"
import { resumeRuns } from "./app/lib/runner.ts"
import { sweepSchedules } from "./app/lib/scheduler.ts"
import { assets } from "./app/assets.ts"
import { router } from "./app/router.ts"

// Maileroo is required: fail before booting anything else if it is not configured.
assertMailConfigured()

const port = Number.parseInt(process.env.PORT ?? "", 10) || 5173
const PURGE_EVERY_MS = 60 * 60 * 1000

const purge = () =>
  Promise.all([purgeStale(), expireTrials()]).catch((error) =>
    console.error("[purge] failed:", error),
  )

// Scheduled Cowork runs: checked every minute. Each due schedule is claimed
// atomically before it fires, so this is safe to run on every instance.
const SCHEDULE_EVERY_MS = 60 * 1000
const sweep = () => sweepSchedules().catch((error) => console.error("[schedules] sweep failed:", error))

// Postgres can lag behind the web service on cold starts; retry init so auth
// and runs recover without a manual restart.
async function boot() {
  for (let attempt = 1; attempt <= 10; attempt++) {
    try {
      await initDb()
      await purge()
      await resumeRuns()
      void sweep()
      return
    } catch (error) {
      console.error(`[boot] init attempt ${attempt} failed:`, error)
      await new Promise((r) => setTimeout(r, 5000))
    }
  }
  console.error("[boot] giving up on database init; auth and runs will fail until restart")
}
void boot()
if (process.env.NODE_ENV === "production") {
  const operatorKey = process.env.AGENT_API_KEY
  if (operatorKey && operatorKey.length < 24) console.warn("[security] AGENT_API_KEY is short; use at least 24 random characters.")
}
void registerDiscordCommands().catch((error) => console.error("[discord] command registration failed:", error))
setInterval(purge, PURGE_EVERY_MS).unref()
setInterval(sweep, SCHEDULE_EVERY_MS).unref()

const server = http.createServer(
  createRequestListener(async (request) => {
    if (new URL(request.url).pathname.startsWith("/api/auth/")) {
      return auth.handler(request)
    }
    return router.fetch(request)
  }),
)

server.on("error", (error) => {
  console.error(error)
  process.exit(1)
})

server.listen(port, () => {
  console.log(`Server listening on http://localhost:${port}`)
})

let shuttingDown = false

function shutdown() {
  if (shuttingDown) return
  shuttingDown = true
  // server.close() stops accepting and drops idle connections; give requests in flight a moment to finish,
  // then cut whatever is left. Don't hang forever on stuck connections.
  setTimeout(() => server.closeAllConnections(), 8_000).unref()
  setTimeout(() => process.exit(1), 10_000).unref()
  server.close(() => Promise.allSettled([assets.close(), pool.end()]).finally(() => process.exit(0)))
}

process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)
