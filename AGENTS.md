# Controller — unified Remix app

Single Remix 3.3.0 app: marketing site + Console overlay + agent backend
(native Remix Request/Response routes under `app/actions/`).

## Commands

- `npm run dev` — dev server on :5173 (NODE_ENV=development)
- `npm start` — production server (`PORT` env, default 5173)
- `npm run typecheck` — `tsc --noEmit`

## Architecture

- Routes/actions: `app/routes.ts` + `app/actions/controller.tsx` (pages/forms)
  and `app/actions/server.tsx` (JSON API for the Console + bot, under `/api/controller/agent/*`,
  plus `/api/public/status`, and `/api/controller/chat` for Console chat).
- Pages: `app/pages/*`; client entries: `app/ui/*` (`console.tsx` overlay).
  Remix 3.3 navigation events (`rmx:navigation`, `event.finished`): `submit-button.tsx` shows pending UI on every form's
  submit button, and `nav-progress.tsx` (mounted in `Layout`) shows a top progress bar for any link, form or Back/Forward
  navigation. Both degrade to plain buttons/no bar without scripts.
  Frames (`<Frame>`, Remix 3.3): the footer's system status is a lazy, named frame (`/frames/status`, memoized 60s because
  each DB probe is billed). `doc-spy.tsx` keeps
  the docs `#section` in the URL with `updateUrl()`. `app/actions/public/entry.ts` passes `run()` a `resolveFrame` built on
  `defaultResolveFrame`: Back/Forward to public pages reads the HTTP cache (`force-cache`, which is what lets Safari restore
  the scroll position) and page navigations cross-fade with a view transition. Only the pages in `PUBLIC_PAGES` may be
  replayed from cache; anything that depends on the signed-in user must not be added there.
  Console opens via `[data-open-console]` links or ⌘K;
  There is no dashboard page: `CONSOLE_PATH` (`/?console=1`, `ui/paths.ts`) is the home page with the Console
  opened over it, and the `home` action requires a session, plan, verified email and finished onboarding for it.
- Auth: Better Auth (`app/lib/auth.ts`) — email+password, Postgres via the shared `pg`
  Pool (`pool` in `app/lib/db.ts`), `dash()` infra plugin for analytics. Email verification is sent after
  plan selection (Maileroo, `app/lib/mail.ts`) and enforced on the Console address + API.
  `MAILEROO_API_KEY`/`MAILEROO_FROM` are required: `server.ts` calls `assertMailConfigured()` and crashes at startup without them; `/forgot` + `/reset-password`
  handle password resets via emailed links. Signup is rate-limited to 3/IP/24h
  (`signup_attempts` table; only an HMAC of the IP is stored and rows are purged after 24h). Login/signup/plan/verify/forgot are native form
  posts parsed with `remix/data-schema/experimental/form` (`app/lib/forms.ts`, the only file that touches that
  experimental export; failures restore the typed email but never a password); handler mounted at `/api/auth/*` in `server.ts`.
- Tiers (`app/lib/tier.ts`): trial = full access for 30 days (`trialEndsAt`,
  latched `trialUsed` — once per account), free = core toolsets incl.
  `sandbox_exec` (30s cap, egress limited to registries/code hosts via
  `FREE_BOX_ALLOWED_DOMAINS` + built-ins), but no `sandbox_browse` (checked at preview and again before each tool runs in
  `runner.ts`), `FREE_RUNS_PER_DAY` cap (default 10). `/plan` allows
  switching anytime; `expireTrials()` (hourly, in `purge`) nulls expired trial
  plans so users re-choose — trial shows grayed out after use.
- Scheduled Cowork runs: typing a cadence ("every day at 9am: …", "every friday at 5pm …") in
  preview creates a `schedules` row instead of a plan (`app/lib/schedules.ts` parses it
  deterministically — never the model). `sweepSchedules()` (`app/lib/scheduler.ts`) runs every
  minute from `server.ts`, claims each due row atomically (`claimSchedule` — first sweeper wins,
  safe on multiple instances), rebuilds a fresh plan through the normal pipeline, and starts the
  run inside the daily cap. Max 20 per user; bearer-key actor cannot schedule. `schedules` is in
  `deleteAccountData`/`exportPersonalData`.
- Subagents: the runner (never the model) hands clusters of ≥`SUBAGENT_MIN_STEPS` consecutive
  read-only research calls to a nested helper loop (`app/lib/subagent.ts`) — both plan-step queue
  clusters and turn-emitted parallel tool bursts. Trial/operator only, per-run + daily caps,
  depth 1, falls back to a plain batch on failure. Free gets plain auto-parallel batches.
- Agent pipeline (in-process, durable via Postgres): `app/lib/runner.ts`
  executes agent runs (multi-turn tool loop from `app/lib/agent.ts` +
  `app/lib/agent-tools.ts`, max 12 steps). Runs live in the `runs` table;
  state/steps/pending approvals persist in `state`/`approval` jsonb, so
  `resumeRuns()` at boot continues interrupted work. Consecutive
  read-only research calls auto-batch, and on full-access plans a cluster
  of 3+ can go to a helper subagent (`app/lib/subagent.ts`: own context,
  read-only tools, per-run/daily caps, depth 1) that returns one summary.
  Run memory (todos/scratchpad) is derived server-side in
  `app/lib/run-memory.ts`, not by the model. Destructive Discord tools and every
  `http_request` pause for approval (`awaiting_approval`, the pending approval and its token live in the `approval` jsonb).
- Storage: Prisma Postgres via `remix/data-table` (`createPostgresDatabase(pool)`, table definitions in
  `app/data/tables.ts`) on one `pg` Pool shared with Better Auth and sized by `DB_POOL_MAX`; the pooled host is PgBouncer
  in transaction mode. Raw `sql` stays where the builder does not reach (`now()` arithmetic, `ON CONFLICT`, `DELETE ...
  RETURNING`, DDL). `db.migrate()` is not used on purpose: its runner takes a session-level advisory lock, which
  transaction pooling cannot keep on one backend, so `initDb` is idempotent DDL. Better Auth's tables are queried with
  raw SQL (reserved word `"user"`, camelCase columns) — `app/lib/db.ts`
  (`runs`, Better Auth tables, `goal_kv`, `signup_attempts`) and
  `app/lib/store.ts` (kv). `purgeStale()` runs hourly + at boot: expired
  sessions/verification rows and finished runs older than 30 days.
- Execution: one Modal Sandbox per run (`app/lib/box.ts`; the `modal` npm SDK lives in
  `app/lib/box-modal.ts` and reads `MODAL_TOKEN_ID`/`MODAL_TOKEN_SECRET` itself). App name, image and
  lifetimes are constants in `box-modal.ts`. Sandbox name persisted in
  `goal_kv` for crash resume. Free boxes get a deny-by-default egress
  policy (`FREE_BOX_ALLOWED_DOMAINS` + built-ins). `sandbox_browse` uses steel.dev
  sessions (`STEEL_API_KEY`); `sandbox_exec` runs shell commands in the same
  sandbox (all plans). Every `sandbox_exec` command is syntax-checked (`bash -n`
  via base64 probe) before it really runs. Runs whose plan includes
  `sandbox_exec` warm the sandbox eagerly at run start (`warmRunBox`). The box
  holds no secrets.
- Agent model: the self-hosted Modal endpoint (`app/lib/modal-llm.ts`,
  `MODAL_LLM_URL` + optional `MODAL_LLM_TIMEOUT_MS`) is the ONLY model
  backend — plan, turn, and Console chat all call it, and there is no
  hosted-LLM fallback: a cold start, timeout, or invalid JSON fails the
  call. All llama-server calls send `response_format: json_object` unless
  `MODAL_LLM_JSON_MODE=off`. Request routing, fastest first:
  1. `app/lib/intent.ts` — multi-class TF-IDF intent classifier (12 labels,
     verified identical to its sklearn source). Confident Discord intents go
     to `app/lib/fastlane.ts`, which builds the plan in code (slot grammars +
     live guild entity resolution, ~5ms, no model call); anything ambiguous
     returns null and falls through. `discord_other` and unplaceable clauses
     get a ranked slot-grammar fallback (`parseDiscordOther`) before giving up.
  2. `modalGenerateJson` — the main model for everything the fast lane
     can't parse. (`gate.ts`'s `discordScore()` still feeds trajectory
     metadata only; the 350M specialist was removed.) Completed runs log
     one `[trajectory]` JSONL line (only when `LOG_TRAJECTORIES=1`; off by default because it
     writes prompts and tool outputs to process logs, which the privacy policy's 30-day deletion does not cover) (steps + answer + route/intent/gateScore)
     for fine-tuning data.
- Bot-facing JSON API also accepts `Authorization: Bearer $AGENT_API_KEY`.

## Env vars (see .env.example)

`DATABASE_URL` (Prisma Postgres pooled string), `DB_POOL_MAX` (optional), `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `BETTER_AUTH_API_KEY` (optional, infra dashboard), `MAILEROO_API_KEY`, `MAILEROO_FROM`, `MODAL_TOKEN_ID`, `MODAL_TOKEN_SECRET`, `MODAL_LLM_URL` (required — the only model backend), `MODAL_LLM_TIMEOUT_MS`, `MODAL_LLM_JSON_MODE`, `STEEL_API_KEY`,
`DISCORD_TOKEN`, `DISCORD_APP_ID`, `DISCORD_APP_PUBLIC_KEY`, optional `DISCORD_GUILD_ID` (bearer API key only), optional `AGENT_API_KEY`, `PORT`, `NODE_ENV`.

Deploy: `render.yaml` (Render web service, `npm ci` / `npm start`; health check is `/healthz`, which does
not query the database because Prisma Postgres bills per query).

## Discord server linking (per user)
- Users link their own server: run `/link` in it (needs Manage Server; the command is registered at boot) → the bot
  replies privately with a 6-letter code (e.g. `DGF-GFJ`, 10 min, single use) → the user enters it in Console → Task.
- `POST /api/discord/interactions` verifies Discord's Ed25519 signature (`DISCORD_APP_PUBLIC_KEY`); set it as the
  Interactions Endpoint URL in the Developer Portal. Code: `app/lib/discord.ts`; tables: `discord_link_codes`,
  `discord_connections` (one server per account, one account per server).
- Discord tools get their guild from the run owner's connection (`guildForUser` in `runner.ts`), looked up before every
  Discord call. `DISCORD_GUILD_ID` is only the fallback for the operator bearer key.
- Console has two modes: Chat (`/api/controller/chat`; when it proposes a task the plan card appears inline in the chat
  with Run/Cancel) and Task (task history, approvals, and the same plan card for tasks typed there). Chat first tries
  `app/lib/replies.ts` — deterministic template replies for greetings, capabilities, plans, linking, status and
  out-of-scope requests (returns null on anything ambiguous, so the model path is unchanged for real work). Tasks do NOT require
  a linked server — the connect card is shown inside Task as a section when Discord isn't linked, and the plan prompt
  tells the model to avoid discord_* tools until one is (`discordConnected` in `agentPreview`).

## Security notes
- Approval cards are built by `describeCall()` from the real tool + arguments, never from the model's `label`.
- Always approved by a person: destructive Discord tools, role add/remove, and every `http_request` (a GET can exfiltrate).
- `http_request` resolves DNS and re-checks every redirect hop against private ranges; `discord_send_message` sends
  `allowed_mentions: {parse: []}`.
- Rate limits use `clientIp()` (`app/lib/net.ts`), never the first `X-Forwarded-For` entry. JSON bodies are capped
  (`readLimitedText`). State-changing `/api/controller/*` calls must be same-origin (router.ts).

## Tests
- `npm test` runs `remix test --type server` over `tests/**/*.test.ts` (`remix/test` + `remix/assert`), then Node's built-in runner over
  `tests/**/*.node-test.ts`: those four files lean on `node:test`'s global `mock` and fake timers and have not been ported. No database, no network.
  CI (`.github/workflows/ci.yml`) runs `typecheck` and `test` on every push.
- They cover the security-critical pure logic: approval rules and approval-card text, Discord tool → API request
  building (and that IDs can't alter the path), private-address blocking, Discord signature checks and the `/link`
  command, link codes, client-IP/rate-limit/body-size/Origin helpers, email escaping, plan expiry, model-name check.
- Keep that logic free of database/SDK imports (see `app/lib/tool-rules.ts`, `net.ts`, `discord.ts`) so it stays testable;
  pass the database in (`LinkCodeStore`) instead of importing it.

## Sandboxes and usage caps
- Every run gets its *own* Modal sandbox (own network policy, nothing shared between people) and there is no limit on how
  many run at once. Modal reaps an idle box after its idle timeout; a reclaimed sandbox loses its files and the tool says so.
- Caps (tier.ts, env-tunable): runs/day `FREE_RUNS_PER_DAY`=10, `TRIAL_RUNS_PER_DAY`=100; shell minutes/day
  `FREE_SANDBOX_MINUTES_PER_DAY`=10, `TRIAL_SANDBOX_MINUTES_PER_DAY`=30. The operator bearer key is uncapped.
- Browser sessions bill per minute, so `sandbox_browse` sessions are limited by a gate (`SandboxGate`,
  `steelGate` in `agent-tools.ts`; it lives in this process's memory, so run a single instance): `STEEL_SLOTS`=2 concurrent, idle release after `STEEL_IDLE_SECONDS`=60
  (which also releases the Steel session), `STEEL_MAX_HOLD_SECONDS`=300, `STEEL_MAX_WAIT_SECONDS`=90.

## Future work (noted, not built)
- Announcements section SHIPPED at `/announcements` (`app/pages/announcements.tsx`); homepage badge now reads "Live | Announcements". A blog section was considered and dropped.

## Security and run-state rules (keep these true)
- A run saves `state.current` ("chosen" before approval, "running" once its tool starts) together with the queue it
  came from. After a restart a "chosen" call is handled again (its approval is still on the run row); a "running"
  call is recorded as interrupted with an unknown outcome and is never executed a second time.
- `requiresApproval(tool, args, ctx)`: every `http_request` and the hard-to-undo Discord tools always ask. Once a run
  is tainted (it has read Discord content, web pages or HTTP responses), `sandbox_browse` and, on a Trial
  sandbox with open internet, `sandbox_exec` also ask, because injected text could be steering them to leak data.
- `http_request` goes through `safe-http.ts`: the private-address check runs inside the socket lookup (no DNS
  rebinding), redirects are re-checked, non-GET redirects to another site are refused, other headers are not
  forwarded cross-site, and bodies are read with a byte cap. Approval cards show the body and headers too.
- Full tool access is Trial or operator only; no plan, Free, or a failed plan lookup gets the restricted set.
- `setRunStatus` never overwrites `cancelled`; approval decisions and the daily run cap are single SQL statements
  (`decideRunApproval`, `createRunWithinLimit`).
- `sandbox_exec` runs under `bash -c` (the syntax check also uses bash, locally via `checkShellSyntax`); command
  output is capped as it streams.
- Form posts (`/login`, `/plan`, ...) get the same Origin check as the Console API; login failures, password-reset
  and verification emails are throttled in `controller.tsx` (Better Auth's own limiter does not see these calls).

## Onboarding and data controls
- `/welcome` (`pages/welcome.tsx`): new accounts are redirected here from the Console address until
  `user."onboardedAt"` is set ("Open the Console" and "Skip setup" both set it). It has no site chrome, only the
  interactive steps: one card at a time on a dimmed screen with a black instruction box (`ui/tour.tsx` +
  `ui/tour-engine.ts`; steps and wording are `data-tour-*` attributes). The practice run and wording quiz are
  client-only and never call the server; linking posts to `/welcome/link`. Without scripts every card is listed.
  Progress is kept in `sessionStorage`. Flash messages are short codes in the URL (`?n=linked`), never text.
- `/settings`: export (`/settings/export`), disconnect server, delete run history, delete account (password + typing
  DELETE; shares the login throttle). All deletion goes through `lib/account-data.ts`, which cancels running runs and
  shuts down their sandbox first. `deleteAccountData` is one transaction; sessions and login accounts cascade from the
  `user` row. If you add a table keyed by user, add it to `deleteAccountData` and to `exportPersonalData`.
- `lib/plan-check.ts`: model-written plans are checked against the live server (channels and roles) before the person
  sees them; approval cards show real names via `nameMap`/`fetchMemberName`.
- Fast lane keeps the person's capitalization for message text and names (`original()` in `fastlane.ts`), and quoted
  text is masked before looking for "and"/"then"/commas (`maskQuotes`).
