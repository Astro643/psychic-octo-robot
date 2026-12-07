// Subagent ("helper") support. The fine-tuned model was never trained to spawn anything, so helpers are
// chosen by the RUNNER, not the model: when a run's queue holds a run of consecutive read-only research
// calls, a Trial/operator run can hand the whole cluster to a nested agent loop instead of firing the
// calls as one batch. The helper gets its own context, may add follow-up reads inside a small turn
// budget, and returns a short findings summary — so the parent spends fewer turns and less context on
// bulky research.
//
// Restrictions (the "Trial gets a restricted version" part):
// - Only full-access runs (Trial or the operator key) ever spawn; Free runs keep the plain batch path.
// - Helpers only ever call PARALLEL_SAFE_TOOLS — pure reads, so no approval can ever be needed inside.
// - Per-run cap and per-day cap, a small turn budget, and depth 1: a helper's loop cannot spawn helpers.
// - If the helper cannot produce a summary (model error, turn budget exhausted), the caller falls back
//   to executing the cluster as a normal parallel batch — delegation can never lose work.

import { PARALLEL_SAFE_TOOLS } from "./tool-rules.ts";
import type { AgentToolCall } from "./agent-tools.ts";

export const SUBAGENT_TOOLS = PARALLEL_SAFE_TOOLS;

export function isSubagentTool(tool: string): boolean {
  return SUBAGENT_TOOLS.has(tool);
}

const envInt = (name: string, fallback: number) => {
  const raw = Number(process.env[name]);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : fallback;
};

// A cluster smaller than this is cheaper as a plain parallel batch — the helper's extra model turns
// only pay off when there is real research to consolidate.
export const SUBAGENT_MIN_STEPS = envInt("SUBAGENT_MIN_STEPS", 3);
// Most assigned calls one helper carries; longer runs are split across iterations.
export const SUBAGENT_MAX_CALLS = envInt("SUBAGENT_MAX_CALLS", 6);
// Turn budget inside the helper loop (each turn is one model call).
export const SUBAGENT_MAX_TURNS = envInt("SUBAGENT_MAX_TURNS", 6);
// Caps: helpers per run, and per user per day. Both env-tunable like the other tier limits.
export const SUBAGENT_MAX_PER_RUN = envInt("SUBAGENT_MAX_PER_RUN", 2);
export const SUBAGENT_DAILY_LIMIT = envInt("TRIAL_SUBAGENTS_PER_DAY", 20);

// How the helper sees its job: the parent's goal, the exact calls to make (arguments are already
// resolved — IDs included), and permission to add follow-up reads before summarizing.
export function subagentBrief(planPrompt: string, calls: AgentToolCall[]): string {
  const assigned = calls
    .map((c) => `${c.tool} — ${c.label} — ${JSON.stringify(c.arguments)}`)
    .join("\n");
  return [
    "You are a subagent inside a Controller run. The main agent handed you one research job.",
    "",
    `Overall goal: ${planPrompt}`,
    "",
    "Make these lookups first (the arguments are already resolved, use them exactly):",
    assigned,
    "",
    "Rules: only read-only tools — discord_get_guild, discord_list_channels, discord_list_roles, discord_list_members, discord_read_messages, sandbox_web_search. Never change anything. If a lookup's result suggests an obvious follow-up read that answers the goal better, you may make up to a few extra reads.",
    'When done, finish with {"type":"final","answer": ...} — a concise summary of the findings (names, IDs, key facts the main agent needs), under 1200 characters. No prose outside the JSON.',
  ].join("\n");
}

export function subagentLabel(calls: AgentToolCall[]): string {
  const tools = [...new Set(calls.map((c) => c.tool))];
  const names = tools.map((t) => t.replace(/^discord_/, "").replace(/^sandbox_/, "").replace(/_/g, " "));
  return `Subagents: ${names.join(", ")} (${calls.length} lookups)`;
}

// Daily counter key — one row per user per UTC day in goal_kv, same store the sandbox warm keys use.
export function subagentDailyKey(userId: string, now = new Date()): string {
  return `subagents:${userId}:${now.toISOString().slice(0, 10)}`;
}
