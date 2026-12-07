import type { Sandbox as ModalSandbox } from "modal"

import {
  modalCreateSandbox,
  modalExec,
  modalFindRunning,
  modalTerminate,
} from "./box-modal.ts"
import { addSandboxSeconds, sandboxSecondsToday } from "./db.ts"
import { kvDel, kvGet, kvSet } from "./store.ts"
import { sandboxSecondsPerDay, type PlanKind } from "./tier.ts"

const STEP_TIMEOUT_MS = 120_000
const BOX_KEY = (runId: string) => `box:${runId}`
// The whole run id: a short prefix could collide with another run's sandbox and attach to it.
const BOX_NAME = (runId: string) => `run-${runId}`

export interface BoxRunResult {
  ok: boolean
  output: string
}

interface RunBox {
  id: string
  name: string
  sandbox: ModalSandbox
  // True when this run had a sandbox earlier that was taken away, so files from earlier commands are gone.
  reset: boolean
}

const hadBox = new Set<string>()

// Free-plan boxes can only reach package registries and common code hosts. Each entry is a domain suffix,
// so subdomains (for example objects.githubusercontent.com) match too. Extra suffixes can be added without
// a deploy through FREE_BOX_ALLOWED_DOMAINS (comma-separated).
const FREE_EGRESS_SUFFIXES = [
  "npmjs.org",
  "npmjs.com",
  "nodejs.org",
  "github.com",
  "githubusercontent.com",
  "pypi.org",
  "pythonhosted.org",
  "debian.org",
  "ubuntu.com",
]

const extraEgress = (process.env.FREE_BOX_ALLOWED_DOMAINS ?? "")
  .split(",")
  .map((d) => d.trim().toLowerCase())
  .filter(Boolean)

// The sandbox bridge (run-bridge.ts) needs free boxes to reach this app's own host —
// the only non-registry destination they get besides the env-configured extras.
const appHost = (() => {
  try {
    return new URL(process.env.BETTER_AUTH_URL ?? "").hostname.toLowerCase()
  } catch {
    return ""
  }
})()

interface BoxOptions {
  // Locks outbound traffic down to package registries and code hosts (Free plan).
  restrictEgress?: boolean
}

const clip = (s: string, max = 6000) => (s.length > max ? s.slice(0, max) + "…" : s)

// One persistent sandbox per run, used by the sandbox_exec tool. Modal creates sandboxes in ~0.1s, so the sandbox
// name (also stored in Postgres) plus a fromName lookup covers both re-attaching after a restart and re-attaching
// after Modal's idle timeout reaped the box. The box holds no secrets. The network allowlist is fixed when the box
// is first created.
async function getOrCreateBox(runId: string, opts?: BoxOptions): Promise<RunBox> {
  const name = BOX_NAME(runId)
  const stored = await kvGet<string>(BOX_KEY(runId))
  const lookup = stored ?? name
  const existing = await modalFindRunning(lookup)
  if (existing) {
    hadBox.add(runId)
    return { id: existing.sandboxId, name: lookup, sandbox: existing, reset: false }
  }

  const reset = hadBox.has(runId)
  const sandbox = await modalCreateSandbox(name, {
    allowlist: opts?.restrictEgress
      ? [...FREE_EGRESS_SUFFIXES, ...extraEgress, ...(appHost ? [appHost] : [])]
      : undefined,
    runTag: runId.slice(0, 8),
  })
  hadBox.add(runId)
  await kvSet(BOX_KEY(runId), name)
  return { id: sandbox.sandboxId, name, sandbox, reset }
}

async function runBoxCommand(box: RunBox, command: string, timeoutMs = STEP_TIMEOUT_MS): Promise<BoxRunResult> {
  try {
    const out = await modalExec(box.sandbox, command, timeoutMs)
    return { ok: out.ok, output: clip(out.output || (out.ok ? "" : "Command failed.")) }
  } catch (error) {
    return { ok: false, output: clip(String((error as Error)?.message ?? error), 2000) }
  }
}

async function deleteRunBox(runId: string) {
  const name = await kvGet<string>(BOX_KEY(runId))
  if (!name) return
  await kvDel(BOX_KEY(runId)).catch(() => {})
  await modalTerminate(name)
}

// Runs one shell command for a run: checks the person's daily sandbox time, runs the command in the run's own
// sandbox (created on first use), and charges the time it took. The operator's API key is not capped.
export async function execInRunBox(
  runId: string,
  userId: string,
  plan: PlanKind | "operator",
  command: string,
  timeoutMs: number,
): Promise<BoxRunResult> {
  if (plan !== "operator") {
    try {
      const cap = sandboxSecondsPerDay(plan)
      if ((await sandboxSecondsToday(userId)) >= cap) {
        return {
          ok: false,
          output: `Today's sandbox time is used up (${Math.round(cap / 60)} minutes on the ${plan} plan). It resets tomorrow. Continue without the shell, or give the user what you have.`,
        }
      }
    } catch (error) {
      console.error("[box] usage check failed:", error) // fail open: a database blip should not stop a task
    }
  }
  const started = Date.now()
  try {
    const box = await getOrCreateBox(runId, { restrictEgress: plan === "free" })
    const result = await runBoxCommand(box, command, timeoutMs)
    return box.reset
      ? { ...result, output: `[A fresh sandbox was started because the previous one was reclaimed; files from earlier commands are gone.]\n${result.output}` }
      : result
  } finally {
    if (plan !== "operator") void addSandboxSeconds(userId, Math.max(1, Math.ceil((Date.now() - started) / 1000))).catch(() => {})
  }
}

// The run is over: remove its sandbox.
export async function endRunBox(runId: string) {
  hadBox.delete(runId)
  await deleteRunBox(runId)
}

// Eagerly create the run's sandbox at run start so the first sandbox_exec finds a warm box instead of paying
// create latency. Modal reaps it after its idle timeout if the run never touches the shell.
export async function warmRunBox(runId: string, opts?: BoxOptions) {
  try {
    await getOrCreateBox(runId, opts)
  } catch (error) {
    console.warn("[box] warm-up failed:", error)
  }
}
