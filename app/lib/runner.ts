import { discordLinkFor, getPlanInfo, OPERATOR_USER_ID, getRun, getRunStatus, listResumableRuns, saveRunState, setRunApproval, setRunStatus, type RunRow } from "./db.ts"
import {
  closeBrowserTab,
  describeCall,
  executeAgentTool,
  PREMIUM_TOOLS,
  requiresApproval,
  taintsRun,
  type AgentToolCall,
  type AgentToolResult,
} from "./agent-tools.ts"
import { fetchGuildEntities, fetchMemberName } from "./fastlane.ts"
import { nameMap } from "./plan-check.ts"
import { PARALLEL_SAFE_TOOLS } from "./tool-rules.ts"
import { generateAgentTurn, MAX_AGENT_TURNS, MAX_PARALLEL_CALLS, type AgentMessage, type AgentPlan, type AgentTodos, type AgentTurn } from "./agent.ts"
import { deriveTodos, extractFacts, mergeScratchpad } from "./run-memory.ts"
import { registerRunBridge, unregisterRunBridge } from "./run-bridge.ts"
import {
  isSubagentTool,
  SUBAGENT_DAILY_LIMIT,
  SUBAGENT_MAX_CALLS,
  SUBAGENT_MAX_PER_RUN,
  SUBAGENT_MAX_TURNS,
  SUBAGENT_MIN_STEPS,
  subagentBrief,
  subagentDailyKey,
  subagentLabel,
} from "./subagent.ts"
import { kvGet, kvSet } from "./store.ts"
import { compactMessages } from "./compact.ts"
import { critiqueRun, MAX_CRITIC_RETRIES } from "./verify.ts"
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
  // The run has read content a stranger could have written (Discord messages, web pages). See tool-rules.ts.
  tainted?: boolean
  // The call(s) being handled right now, saved together with the queue they were taken from so a restart can
  // neither repeat them nor lose them. "chosen": picked, may still be waiting for approval. "running": its
  // tool(s) had started. A parallel batch is saved as `calls`; a single call as `call`.
  current?: { call?: AgentToolCall; calls?: AgentToolCall[]; phase: "chosen" | "running" }
  // The model's working memory, rewritten on every model turn and persisted so a restart keeps it.
  todos?: AgentTodos
  scratchpad?: string
  // How many times the end-of-run critic has sent the run back to work.
  criticRetries?: number
  // Helpers spawned by this run so far — the per-run subagent cap survives restarts via state.
  subagentsUsed?: number
}

// A fresh run starts with the plan's own steps as its todo list, so the model always sees what the run set out
// to do even before its first turn.
function seedTodos(plan: AgentPlan): AgentTodos {
  return {
    done: [],
    remaining: plan.steps.map((step) => step.label).filter(Boolean).slice(0, 20),
    blocked: [],
  }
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
    tainted: prior?.tainted === true,
    current: prior?.current,
    todos: prior?.todos ?? plan.todos ?? seedTodos(plan),
    scratchpad: prior?.scratchpad ?? plan.scratchpad,
    criticRetries: prior?.criticRetries,
    subagentsUsed: prior?.subagentsUsed,
  }
}

async function isCancelled(runId: string) {
  return (await getRunStatus(runId)) === "cancelled"
}

// Registers the wake-up BEFORE the run row is read. An approve/cancel that lands between the read and the wait then
// still wakes the run at once instead of leaving it asleep until the next poll.
function armWaiter(runId: string) {
  let wake!: () => void
  const promise = new Promise<void>((resolve) => (wake = resolve))
  waiters.set(runId, wake)
  return {
    promise,
    disarm: () => {
      if (waiters.get(runId) === wake) waiters.delete(runId)
    },
  }
}

// Same value, whatever the key order: Postgres jsonb stores object keys in its own order, so a call that went
// through the database must still compare equal to the original.
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(",")}}`
  }
  return JSON.stringify(value) ?? "null"
}

const sameCall = (a: AgentToolCall, b: AgentToolCall) => a.tool === b.tool && stable(a.arguments) === stable(b.arguments)

// Waits for the owner to approve or reject a destructive tool call. The pending
// call and its decision live in the runs.approval column so a restart resumes
// the wait instead of losing it.
// Real channel, role and member names for an approval card, so it reads "kick @alex (1234…)" instead of a bare ID.
// Best effort: any failure just means the card shows IDs, as before.
async function namesForCard(userId: string, call: AgentToolCall): Promise<Record<string, string>> {
  try {
    const guildId = (await discordLinkFor(userId))?.guild_id
    if (!guildId) return {}
    const entities = await fetchGuildEntities(guildId)
    const names = entities ? nameMap(entities) : {}
    // Only the first 100 members are known up front; look the target up directly when it is someone else.
    const args = (call.arguments ?? {}) as Record<string, unknown>
    for (const key of ["user_id", "target_id"]) {
      const id = args[key]
      if (typeof id === "string" && !names[id]) {
        const name = await fetchMemberName(guildId, id)
        if (name) names[id] = `@${name}`
      }
    }
    return names
  } catch {
    return {}
  }
}

async function awaitApproval(
  runId: string,
  call: AgentToolCall,
  userId: string,
): Promise<"approved" | "rejected" | "cancelled"> {
  const current = await getRun(runId)
  const existing = current?.approval as ApprovalInfo | null
  if (!existing?.call || !sameCall(existing.call, call)) {
    const approval: ApprovalInfo = {
      token: crypto.randomUUID(),
      tool: call.tool,
      label: describeCall(call, await namesForCard(userId, call)),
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
    const waiter = armWaiter(runId)
    const run = await getRun(runId)
    if (!run || run.status === "cancelled") {
      waiter.disarm()
      return "cancelled"
    }
    const approval = run.approval as ApprovalInfo | null
    if (approval?.decision) {
      waiter.disarm()
      await setRunApproval(runId, null)
      await setRunStatus(runId, "processing")
      return approval.decision
    }
    await Promise.race([waiter.promise, sleep(DECISION_POLL_MS)])
    waiter.disarm()
  }
  await setRunApproval(runId, null)
  await setRunStatus(runId, "processing")
  return "rejected"
}

// The model rewrites its task list and notes every turn; keep whichever fields it actually sent.
function applyTurnMemory(state: AgentState, turn: AgentTurn) {
  if (turn.todos) state.todos = turn.todos
  if (turn.scratchpad !== undefined) state.scratchpad = turn.scratchpad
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
  unregisterRunBridge(runId)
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

  // Full tool access is for the operator's key and for an active Trial. Everyone else (Free, no plan, or a plan
  // lookup that failed) gets the restricted set, so a database blip can never widen access. The plan is read once;
  // its end date is checked again before every tool, so a trial that runs out mid-run stops getting full access.
  const planInfo = await getPlanInfo(run.user_id).catch(() => null)
  const isOperator = run.user_id === OPERATOR_USER_ID
  const fullAccess = () => isOperator || effectivePlan(planInfo) === "trial"
  // Caps follow the plan; someone with no active plan gets the strictest ones. The operator's API key is uncapped.
  const tier = () => (isOperator ? ("operator" as const) : (planKind(planInfo) ?? ("free" as const)))
  const approvalContext = () => ({ tainted: state.tainted === true, openNetwork: fullAccess() })

  const execute = async (call: AgentToolCall): Promise<AgentToolResult> => {
    if (!fullAccess() && PREMIUM_TOOLS.has(call.tool)) {
      return { ok: false, output: "This tool is only available on the Trial plan." }
    }
    // Looked up before every Discord tool, so unlinking a server takes effect even in the middle of a run.
    const guildId = call.tool.startsWith("discord_")
      ? ((await discordLinkFor(run.user_id).catch(() => null))?.guild_id ?? null)
      : null
    return executeAgentTool(call, { runId, free: !fullAccess(), guildId, userId: run.user_id, plan: tier() })
  }

  // The sandbox bridge (run-bridge.ts): scripts inside the box can call this run's read-only
  // tools through controller-call. Registered for the run's lifetime; finishRun removes it.
  registerRunBridge(runId, {
    execute: (call) => execute(call),
    onTaint: () => {
      if (!state.tainted) {
        state.tainted = true
        void saveRunState(runId, state).catch(() => {})
      }
    },
  })

  // The model was trained before todos/scratchpad existed, so it never emits them — the runner
  // derives both from ground truth after every step instead (see run-memory.ts).
  const refreshMemory = (call: AgentToolCall, result: AgentToolResult) => {
    state.todos = deriveTodos(state.steps, state.queue)
    const facts = extractFacts(call.tool, result.ok, result.output)
    if (facts.length) state.scratchpad = mergeScratchpad(state.scratchpad, facts)
  }

  // Runs one approved (or approval-free) call. It is marked "running" and saved first, so a restart in the middle
  // of it is recorded as an interrupted step with an unknown outcome rather than executed a second time.
  const runCall = async (call: AgentToolCall) => {
    state.current = { call, phase: "running" }
    await saveRunState(runId, state)
    const result = await execute(call)
    if (taintsRun(call.tool, approvalContext())) state.tainted = true
    state.current = undefined
    pushToolExchange(state, call, result)
    refreshMemory(call, result)
    await saveRunState(runId, state)
  }

  // A parallel batch of read-only calls: all started together, one result recorded per call. The batch is
  // saved as "running" first, so a restart marks every call in it interrupted rather than re-running any.
  const runBatch = async (calls: AgentToolCall[]) => {
    state.current = { calls, phase: "running" }
    await saveRunState(runId, state)
    const results = await Promise.all(calls.map((entry) => execute(entry)))
    calls.forEach((entry) => {
      if (taintsRun(entry.tool, approvalContext())) state.tainted = true
    })
    state.current = undefined
    calls.forEach((entry, index) => {
      pushToolExchange(state, entry, results[index])
      refreshMemory(entry, results[index])
    })
    await saveRunState(runId, state)
  }

  // Subagent ("helper") support — see subagent.ts. Helpers are chosen by the runner, never the model:
  // a run of consecutive read-only research calls in the queue can be handed to a nested agent loop
  // that consolidates them into one summary. Full-access runs only, capped per run and per day.
  const subagentQuota = async (): Promise<boolean> => {
    if (!fullAccess()) return false
    if ((state.subagentsUsed ?? 0) >= SUBAGENT_MAX_PER_RUN) return false
    const key = subagentDailyKey(run.user_id)
    const used = (await kvGet<number>(key).catch(() => 0)) ?? 0
    if (used >= SUBAGENT_DAILY_LIMIT) return false
    await kvSet(key, used + 1).catch(() => {})
    return true
  }

  // Hands a cluster of read-only calls to a helper when quota allows; returns true when the
  // cluster was handled (helper ran, or it failed and the cluster ran as a plain batch).
  // Returns false when the cluster is too small or the quota is spent — caller batches it.
  const delegateCluster = async (cluster: AgentToolCall[]): Promise<boolean> => {
    if (cluster.length < SUBAGENT_MIN_STEPS || !(await subagentQuota())) return false
    state.subagentsUsed = (state.subagentsUsed ?? 0) + 1
    const helper: AgentToolCall = {
      // Pseudo-tool: records the helper job in state/messages; it is never passed to executeAgentTool.
      tool: "agent_subagent" as AgentToolCall["tool"],
      label: subagentLabel(cluster),
      arguments: { task: subagentBrief(plan.prompt, cluster) },
    }
    state.current = { call: helper, phase: "running" }
    await saveRunState(runId, state)
    const result = await runSubagent(cluster)
    if (result.tainted) state.tainted = true
    state.current = undefined
    pushToolExchange(state, helper, { ok: result.ok, output: result.output })
    if (!result.ok && !result.cancelled && !(await isCancelled(runId))) {
      // The subagent could not deliver — run the cluster as a plain batch so the work still
      // happens. Delegation can never lose the calls it was given.
      state.current = { calls: cluster, phase: "chosen" }
      await saveRunState(runId, state)
      await runBatch(cluster)
    }
    refreshMemory(helper, { ok: result.ok, output: result.output })
    await saveRunState(runId, state)
    return true
  }

  // One helper job: its own message context and turn loop, restricted to read-only tools (which can
  // never need approval), returning a findings summary. Any failure degrades to ok:false and the
  // caller falls back to the plain batch — delegation can never lose the work.
  const runSubagent = async (
    calls: AgentToolCall[],
  ): Promise<{ ok: boolean; output: string; tainted: boolean; cancelled?: boolean }> => {
    const inner: AgentState = { messages: [{ role: "user", content: subagentBrief(plan.prompt, calls) }], steps: [], queue: [] }
    let tainted = false
    for (let turn = 0; turn < SUBAGENT_MAX_TURNS; turn++) {
      if (await isCancelled(runId)) return { ok: false, output: "Cancelled by the user.", tainted, cancelled: true }
      inner.messages = compactMessages(inner.messages)
      let agentTurn: AgentTurn
      try {
        agentTurn = await generateAgentTurn(inner.messages, {
          plan: fullAccess() ? "full" : "free",
          memory: { todos: null, scratchpad: "" },
        })
      } catch {
        break // model failure — fall through to the synthesized summary below
      }
      if (agentTurn.type === "final") {
        return { ok: true, output: agentTurn.answer.slice(0, 4000), tainted }
      }
      const wanted = agentTurn.type === "tools" ? agentTurn.calls : [agentTurn.call]
      // Subagents may only read: anything else is refused in-band (recorded like a failed call, so the
      // message history stays in the assistant→tool shape the model was trained on) and it continues.
      const allowed = wanted.filter((entry) => isSubagentTool(entry.tool))
      if (allowed.length) {
        const results = await Promise.all(allowed.map((entry) => execute(entry)))
        allowed.forEach((entry, index) => {
          if (taintsRun(entry.tool)) tainted = true
          pushToolExchange(inner, entry, results[index])
        })
      }
      for (const entry of wanted) {
        if (!isSubagentTool(entry.tool)) {
          pushToolExchange(inner, entry, {
            ok: false,
            output: "Subagents can only use read-only research tools — this call was refused.",
          })
        }
      }
    }
    // No final answer within the turn budget: hand back a mechanical digest of what the helper saw
    // rather than nothing — the parent still gets usable findings.
    const seen = inner.steps.slice(-4).map((s) => `${s.tool}: ${s.output.slice(0, 600)}`)
    return {
      ok: seen.length > 0,
      output:
        (seen.length
          ? `Subagent finished without a summary after ${inner.steps.length} lookups. Raw findings:\n${seen.join("\n---\n")}`
          : "Subagent produced no results."),
      tainted,
    }
  }

  // Picks up where an earlier process stopped. A parallel batch that was mid-flight is treated the same way
  // as a single call: every call in it is recorded as interrupted with an unknown outcome, never re-run.
  const interruptedCalls = () =>
    state.current?.calls ?? (state.current?.call ? [state.current.call] : [])
  if (state.current?.phase === "running") {
    for (const call of interruptedCalls()) {
      pushToolExchange(state, call, {
        ok: false,
        output: "The server restarted while this step was running, so whether it finished is unknown. Inspect the current state before retrying it.",
      })
    }
    state.current = undefined
  } else if (state.current?.phase === "chosen") {
    state.queue.unshift(...interruptedCalls()) // handled again below; approvals (if any) are still on the run row
    state.current = undefined
  }
  await saveRunState(runId, state)

  try {
    // Eager sandbox: when the plan touches the shell, create the run's sandbox
    // now so the first command (and any simulation) finds a warm box. The gate
    // still applies, and the idle timeout reaps it if the run never execs.
    if (plan.steps.some((step) => step.tool === "sandbox_exec")) {
      await warmRunBox(runId, { restrictEgress: !fullAccess() })
    }

    while (state.steps.length < MAX_AGENT_TURNS) {
      if (await isCancelled(runId)) {
        await finishRun(runId, "cancelled", { summary: plan.summary, steps: state.steps, answer: "Cancelled by the user." })
        return
      }

      let call = state.queue.shift() ?? null
      // Auto-parallel / subagent: preview-plan steps are fully specified upfront and cannot see each
      // other's results, so consecutive read-only calls that need no approval commute. A big enough
      // cluster on a full-access run goes to a helper (subagent.ts) that consolidates it into one
      // summary; anything smaller — or a run without helper quota — stays a plain parallel batch.
      // Unsafe calls stop the cluster and fall through to the sequential path.
      if (
        call &&
        isSubagentTool(call.tool) &&
        !requiresApproval(call.tool, call.arguments, approvalContext())
      ) {
        const cluster = [call]
        while (
          cluster.length < SUBAGENT_MAX_CALLS &&
          state.queue.length &&
          isSubagentTool(state.queue[0].tool) &&
          !requiresApproval(state.queue[0].tool, state.queue[0].arguments, approvalContext())
        ) {
          cluster.push(state.queue.shift() as AgentToolCall)
        }
        if (await delegateCluster(cluster)) continue
        const batch = cluster.slice(0, MAX_PARALLEL_CALLS)
        if (cluster.length > MAX_PARALLEL_CALLS) {
          state.queue.unshift(...cluster.slice(MAX_PARALLEL_CALLS))
        }
        if (batch.length > 1) {
          state.current = { calls: batch, phase: "chosen" }
          await saveRunState(runId, state)
          await runBatch(batch)
          continue
        }
        call = batch[0]
      }
      if (!call) {
        // A self-contained plan (e.g. written on-device) can carry its own closing answer. Use it only when
        // every step succeeded — the answer was written before execution, so a failed step means the model
        // must look at what actually happened instead of repeating a claim that may be false.
        if (plan.answer && state.steps.every((step) => step.ok)) {
          state.answer = plan.answer
          await saveRunState(runId, state)
          break
        }
        // Long runs outgrow the context window with stale tool dumps; clip old exchanges before asking
        // the model for its next move. Todos and scratchpad carry the durable facts across the cut.
        const compacted = compactMessages(state.messages)
        if (compacted !== state.messages) {
          state.messages = compacted
          await saveRunState(runId, state)
        }
        let turn: AgentTurn
        try {
          turn = await generateAgentTurn(state.messages, {
            plan: fullAccess() ? "full" : "free",
            memory: { todos: state.todos ?? null, scratchpad: state.scratchpad ?? "" },
          })
        } catch (error) {
          // The model is the only thing that can say *why* a run ended well — but when every step
          // succeeded, a mechanical summary beats failing the whole run over a flaky endpoint.
          if (!state.steps.every((step) => step.ok) || state.steps.length === 0) throw error
          const done = state.steps.map((step) => step.label || step.tool).filter(Boolean)
          state.answer = `Finished: ${done.join("; ")}.`
          await saveRunState(runId, state)
          break
        }
        applyTurnMemory(state, turn)
        if (turn.type === "final") {
          // The critic checks the draft answer against what was asked and done. A "gap" sends the
          // run back to work (bounded); anything else — pass, or the critic itself failing — lets
          // the run finish with the model's answer (or the critic's tightened wording).
          const verdict = await critiqueRun({
            request: plan.prompt,
            summary: plan.summary,
            todos: state.todos ?? null,
            steps: state.steps,
            answer: turn.answer,
          })
          if (
            verdict?.verdict === "gap" &&
            verdict.missing.length > 0 &&
            (state.criticRetries ?? 0) < MAX_CRITIC_RETRIES &&
            state.steps.length < MAX_AGENT_TURNS
          ) {
            state.criticRetries = (state.criticRetries ?? 0) + 1
            state.messages.push({
              role: "user",
              content:
                `Verification found this request is not finished yet: ${verdict.missing.join("; ")}. ` +
                "Continue working on the missing parts, or answer again explaining clearly why each one cannot be done.",
            })
            await saveRunState(runId, state)
            continue
          }
          state.answer = verdict?.answer ?? turn.answer
          await saveRunState(runId, state)
          break
        }
        if (turn.type === "tools") {
          const calls = turn.calls
          // Parallel only when EVERY call is a read that can never need approval; anything else falls back
          // to the sequential path so approvals and write ordering are preserved exactly.
          const parallel = calls.every(
            (entry) =>
              PARALLEL_SAFE_TOOLS.has(entry.tool) &&
              !requiresApproval(entry.tool, entry.arguments, approvalContext()),
          )
          if (parallel) {
            // A turn that asks for a burst of read-only lookups is the same shape as a plan-step
            // cluster: hand it to a subagent when the run has helper quota, else batch it.
            const cluster = calls.slice(0, SUBAGENT_MAX_CALLS)
            const rest = calls.slice(SUBAGENT_MAX_CALLS)
            if (rest.length) state.queue.unshift(...rest)
            if (await delegateCluster(cluster)) continue
            state.current = { calls: cluster, phase: "chosen" }
            await saveRunState(runId, state)
            await runBatch(cluster)
            continue
          }
          call = calls[0]
          state.queue.unshift(...calls.slice(1))
        } else {
          call = turn.call
        }
      }
      // Saved together with the shortened queue: from here a restart finds this call in `current`, not twice.
      state.current = { call, phase: "chosen" }
      await saveRunState(runId, state)

      if (requiresApproval(call.tool, call.arguments, approvalContext())) {
        const decision = await awaitApproval(runId, call, run.user_id)
        if (decision === "cancelled") {
          await finishRun(runId, "cancelled", { summary: plan.summary, steps: state.steps, answer: "Cancelled by the user." })
          return
        }
        if (decision === "approved") {
          await runCall(call)
        } else {
          state.current = undefined
          pushToolExchange(state, call, { ok: false, output: "Rejected by the user." })
          refreshMemory(call, { ok: false, output: "Rejected by the user." })
          await saveRunState(runId, state)
        }
      } else {
        await runCall(call)
      }
    }

    // A plan that used its whole step budget never re-entered the loop, so apply its own answer here too —
    // still only when every step succeeded.
    if (!state.answer && plan.answer && state.steps.every((step) => step.ok)) {
      state.answer = plan.answer
    }

    if (!state.answer && state.steps.length >= MAX_AGENT_TURNS) {
      state.answer = `Stopped after the ${MAX_AGENT_TURNS}-step limit before reaching a final answer. The steps above show what was done; ask again to continue.`
    }

    // Optional training-data log: one JSONL row per finished run. It holds prompts and tool outputs (including
    // Discord messages the agent read), which the privacy policy says are deleted after 30 days, and process logs
    // are not. So it is off unless the operator sets LOG_TRAJECTORIES=1 and accepts that.
    if (process.env.LOG_TRAJECTORIES === "1") {
      console.log(
        `[trajectory] ${JSON.stringify({
          type: "agent_trajectory",
          runId,
          userId: run.user_id,
          tier: tier(),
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
    }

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

// Runs once at server boot: anything still in flight rejoins the pipeline. Agent runs resume from their persisted
// message/step state, including a pending approval wait.
export async function resumeRuns() {
  try {
    for (const run of await listResumableRuns()) startAgentRun(run.id)
  } catch (error) {
    console.error("run recovery failed:", error)
  }
}
