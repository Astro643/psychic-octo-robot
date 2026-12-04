import { discordLinkFor, getPlanInfo, OPERATOR_USER_ID, getRun, getRunStatus, listResumableRuns, saveRunState, setRunApproval, setRunStatus, type RunRow } from "./db.ts"
import {
  closeBrowserTab,
  describeCall,
  executeAgentTool,
  PREMIUM_TOOLS,
  requiresApproval,
  type AgentToolCall,
  type AgentToolResult,
} from "./agent-tools.ts"
import { generateAgentTurn, MAX_AGENT_TURNS, type AgentMessage, type AgentPlan } from "./agent.ts"
import { endRunBox, warmRunBox } from "./box.ts"
import { effectivePlan, planKind } from "./tier.ts"

// While a run waits for an approval, approve/cancel requests wake it immediately (see `waiters`). This poll is only
// a fallback (for example after a restart), and each poll is a billed database query, so keep it slow.
const DECISION_POLL_MS = 15_000
const APPROVAL_TIMEOUT_MS = 24 * 60 * 60 * 1000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// In-memory wake-ups so an approve/cancel request does not wait for the next poll.
const waiters = new Map<string, () => void>()

function wake(runId: string) {
  const fn = waiters.get(runId)
  if (fn) {
    waiters.delete(runId)
    fn()
  }
}

export function resolveRunControl(runId: string) {
  wake(runId)
}

interface ApprovalInfo {
  token: string
  tool: string
  label: string
  call: AgentToolCall
  decision?: "approved" | "rejected"
}

interface AgentState {
  messages: AgentMessage[]
  steps: { tool: string; label: string; ok: boolean; output: string }[]
  queue: AgentToolCall[]
  answer?: string
}

function initialAgentState(run: RunRow, plan: AgentPlan): AgentState {
  const prior = (run.state ?? null) as Partial<AgentState> | null
  return {
    messages: Array.isArray(prior?.messages) && prior.messages.length
      ? prior.messages
      : [{ role: "user", content: plan.prompt }],
    steps: Array.isArray(prior?.steps) ? prior.steps : [],
    queue: Array.isArray(prior?.queue) ? prior.queue : [...plan.steps],
    answer: prior?.answer,
  }
}

async function isCancelled(runId: string) {
  return (await getRunStatus(runId)) === "cancelled"
}

async function waitTick(runId: string) {
  let fn: (() => void) | undefined
  await Promise.race([
    new Promise<void>((resolve) => {
      fn = () => resolve()
      waiters.set(runId, fn)
    }),
    sleep(DECISION_POLL_MS),
  ])
  if (fn) waiters.delete(runId)
}

// Waits for the owner to approve or reject a destructive tool call. The pending
// call and its decision live in the runs.approval column so a restart resumes
// the wait instead of losing it.
async function awaitApproval(runId: string, call: AgentToolCall): Promise<"approved" | "rejected" | "cancelled"> {
  const current = await getRun(runId)
  const existing = current?.approval as ApprovalInfo | null
  if (!existing || existing.call.tool !== call.tool || JSON.stringify(existing.call.arguments) !== JSON.stringify(call.arguments)) {
    const approval: ApprovalInfo = {
      token: crypto.randomUUID(),
      tool: call.tool,
      label: describeCall(call),
      call,
    }
    await setRunApproval(runId, approval)
    await setRunStatus(runId, "awaiting_approval")
  } else if (existing.decision) {
    await setRunApproval(runId, null)
    await setRunStatus(runId, "processing")
    return existing.decision
  }

  const deadline = Date.now() + APPROVAL_TIMEOUT_MS
  while (Date.now() < deadline) {
    const run = await getRun(runId)
    if (!run) return "cancelled"
    if (run.status === "cancelled") return "cancelled"
    const approval = run.approval as ApprovalInfo | null
    if (approval?.decision) {
      await setRunApproval(runId, null)
      await setRunStatus(runId, "processing")
      return approval.decision
    }
    await waitTick(runId)
  }
  await setRunApproval(runId, null)
  await setRunStatus(runId, "processing")
  return "rejected"
}

function pushToolExchange(state: AgentState, call: AgentToolCall, result: AgentToolResult) {
  state.messages.push({ role: "assistant", content: JSON.stringify({ type: "tool", call }) })
  state.messages.push({
    role: "tool",
    content: `${call.tool} (${result.ok ? "ok" : "failed"}): ${result.output}`,
  })
  state.steps.push({ tool: call.tool, label: call.label, ok: result.ok, output: result.output })
}

async function finishRun(runId: string, status: string, result: unknown) {
  await setRunStatus(runId, status, result)
  closeBrowserTab(runId)
  await endRunBox(runId).catch(() => {})
}

async function failRun(runId: string, error: unknown) {
  console.error(`run ${runId} failed:`, error)
  await finishRun(runId, "failed", {
    error: error instanceof Error ? error.message : String(error),
  }).catch(() => {})
}

export function startAgentRun(runId: string) {
  void runAgent(runId).catch((error) => failRun(runId, error))
}

async function runAgent(runId: string) {
  const run = await getRun(runId)
  if (!run) return
  const plan = run.plan as AgentPlan | null
  if (!plan?.steps) {
    await finishRun(runId, "failed", { error: "Missing agent plan." })
    return
  }
  const state = initialAgentState(run, plan)
  await saveRunState(runId, state)

  // The Free plan has no browser automation. The preview is checked when a run starts, but the
  // agent picks later steps itself, so the limit is enforced again right before each tool executes.
  const planInfo = await getPlanInfo(run.user_id).catch(() => null)
  const isFree = effectivePlan(planInfo) === "free"
  // Caps follow the plan; someone with no active plan gets the strictest ones. The operator's API key is uncapped.
  const tier = run.user_id === OPERATOR_USER_ID ? ("operator" as const) : (planKind(planInfo) ?? ("free" as const))
  const execute = async (call: AgentToolCall): Promise<AgentToolResult> => {
    if (isFree && PREMIUM_TOOLS.has(call.tool)) {
      return { ok: false, output: "This tool is only available on the Trial plan." }
    }
    // Looked up before every Discord tool, so unlinking a server takes effect even in the middle of a run.
    const guildId = call.tool.startsWith("discord_")
      ? ((await discordLinkFor(run.user_id).catch(() => null))?.guild_id ?? null)
      : null
    return executeAgentTool(call, { runId, free: isFree, guildId, userId: run.user_id, plan: tier })
  }

  try {
    // Eager sandbox: when the plan touches the shell, create the run's sandbox
    // now so the first command (and any simulation) finds a warm box. The gate
    // still applies, and the idle timeout reaps it if the run never execs.
    if (plan.steps.some((step) => step.tool === "sandbox_exec")) {
      await warmRunBox(runId, { restrictEgress: isFree })
    }

    // A pending approval survives restarts: resolve it before generating turns.
    // awaitApproval returns an existing decision immediately, so a call that was
    // approved but not yet executed still runs exactly once.
    const pending = run.approval as ApprovalInfo | null
    if (pending?.call) {
      const decision = await awaitApproval(runId, pending.call)
      if (decision === "cancelled") {
        await finishRun(runId, "cancelled", { summary: plan.summary, steps: state.steps, answer: "Cancelled by the user." })
        return
      }
      const result: AgentToolResult =
        decision === "approved"
          ? await execute(pending.call)
          : { ok: false, output: "Rejected by the user." }
      pushToolExchange(state, pending.call, result)
      await saveRunState(runId, state)
    }

    while (state.steps.length < MAX_AGENT_TURNS) {
      if (await isCancelled(runId)) {
        await finishRun(runId, "cancelled", { summary: plan.summary, steps: state.steps, answer: "Cancelled by the user." })
        return
      }

      let call = state.queue.shift() ?? null
      if (!call) {
        const turn = await generateAgentTurn(state.messages, {
          plan: tier === "free" ? "free" : "full",
        })
        if (turn.type === "final") {
          state.answer = turn.answer
          break
        }
        call = turn.call
      }

      if (requiresApproval(call.tool, call.arguments)) {
        const decision = await awaitApproval(runId, call)
        if (decision === "cancelled") {
          await finishRun(runId, "cancelled", { summary: plan.summary, steps: state.steps, answer: "Cancelled by the user." })
          return
        }
        const result: AgentToolResult =
          decision === "approved"
            ? await execute(call)
            : { ok: false, output: "Rejected by the user." }
        pushToolExchange(state, call, result)
      } else {
        const result = await execute(call)
        pushToolExchange(state, call, result)
      }
      await saveRunState(runId, state)
    }

    // One JSONL row per finished run: real trajectories are the training data
    // for the self-hosted model, so log them even when runs end early.
    console.log(
      `[trajectory] ${JSON.stringify({
        type: "agent_trajectory",
        runId,
        userId: run.user_id,
        tier,
        prompt: plan.prompt,
        summary: plan.summary,
        steps: state.steps,
        answer: state.answer || null,
        backend: "modal",
        route: plan.route ?? null,
        intent: plan.intent ?? null,
        intentConfidence: plan.intentConfidence ?? null,
        gateScore: plan.gateScore ?? null,
      })}`,
    )

    await finishRun(runId, "completed", {
      prompt: plan.prompt,
      summary: plan.summary,
      steps: state.steps,
      answer: state.answer || "Agent run finished.",
    })
  } catch (error) {
    await failRun(runId, error)
  }
}

// Runs once at server boot: anything still in flight rejoins the pipeline.
// Agent runs resume from their persisted message/step state, including a
// pending approval wait. Runs created by the retired shell-plan path ("plan"
// kind) can no longer execute, so they are closed out instead of left hanging.
export async function resumeRuns() {
  try {
    const runs = await listResumableRuns()
    for (const run of runs) {
      if (run.kind === "plan") {
        await finishRun(run.id, "failed", {
          error: "This request type is no longer supported. Please run it again.",
        }).catch(() => {})
      } else {
        startAgentRun(run.id)
      }
    }
  } catch (error) {
    console.error("run recovery failed:", error)
  }
}
