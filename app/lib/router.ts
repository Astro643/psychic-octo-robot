import {
  MAX_TOOL_CALLS,
  parseAgentToolCall,
  PREMIUM_TOOLS,
  TOOL_NAMES,
  type AgentToolCall,
  type AgentToolName,
} from "./agent-tools.ts";
import type { AgentPlan } from "./agent.ts";

// Client for the self-hosted router model (Modal endpoint serving the
// fine-tuned Qwen3-4B GGUF). The router maps a user prompt to a plan JSON:
//   {intent, needs_clarification, clarifying_question, steps:[{tool,label,arguments}]}
//
// Modes (ROUTER_MODE env):
//   shadow (default): router runs in background, Gemini always decides,
//                     every comparison is logged to router_shadow.
//   lead:             router is awaited first; when routerMayLead() passes,
//                     the router's plan is used and Gemini is skipped.
//                     Otherwise Gemini decides and the comparison is logged.

export interface RouterOutput {
  intent: string;
  needs_clarification: boolean;
  clarifying_question: string | null;
  steps: AgentToolCall[];
}

const VALID_TOOLS = new Set<string>(TOOL_NAMES);

export function routerEnabled(): boolean {
  return Boolean(process.env.ROUTER_URL);
}

export function routerMode(): "shadow" | "lead" {
  return process.env.ROUTER_MODE === "lead" ? "lead" : "shadow";
}

function routerTimeoutMs(): number {
  const n = Number(process.env.ROUTER_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 45_000;
}

// Tools the router may LEAD on in lead mode. Everything else always goes to
// Gemini. Destructive/high-impact Discord tools stay Gemini-led until shadow
// data proves them; the human approval gate still applies either way.
const DEFAULT_LEAD_TOOLS = new Set<string>([
  "sandbox_web_search",
  "sandbox_browse",
  "sandbox_exec",
  "http_request",
  "discord_get_guild",
  "discord_list_channels",
  "discord_list_roles",
  "discord_list_members",
  "discord_read_messages",
  "discord_create_channel",
  "discord_create_role",
  "discord_send_message",
]);

function leadTools(): Set<string> {
  const raw = process.env.ROUTER_LEAD_TOOLS;
  if (!raw) return DEFAULT_LEAD_TOOLS;
  return new Set(raw.split(",").map((t) => t.trim()).filter(Boolean));
}

function sanitizeStep(step: unknown): AgentToolCall | null {
  if (!step || typeof step !== "object" || Array.isArray(step)) return null;
  const s = step as { tool?: unknown; label?: unknown; arguments?: unknown };
  if (typeof s.tool !== "string" || !VALID_TOOLS.has(s.tool)) return null;
  if (typeof s.label !== "string" || !s.label.trim() || s.label.length > 120) return null;
  if (!s.arguments || typeof s.arguments !== "object" || Array.isArray(s.arguments)) return null;
  return parseAgentToolCall({ tool: s.tool, label: s.label.trim(), arguments: s.arguments });
}

export function sanitizeRouterOutput(input: unknown): RouterOutput | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const o = input as Record<string, unknown>;
  const steps = Array.isArray(o.steps) ? o.steps.map(sanitizeStep).filter(Boolean) : [];
  return {
    intent: typeof o.intent === "string" ? o.intent : "",
    needs_clarification: o.needs_clarification === true,
    clarifying_question:
      typeof o.clarifying_question === "string" && o.clarifying_question.trim()
        ? o.clarifying_question.trim()
        : null,
    steps: steps as AgentToolCall[],
  };
}

export async function routePrompt(prompt: string): Promise<RouterOutput | null> {
  const url = process.env.ROUTER_URL;
  if (!url) return null;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt }),
      signal: AbortSignal.timeout(routerTimeoutMs()),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; output?: unknown };
    if (data?.ok !== true) return null;
    return sanitizeRouterOutput(data.output);
  } catch {
    return null;
  }
}

export interface RouterContext {
  discordConnected?: boolean;
  plan?: "free" | "full";
}

// May the router's output drive the plan instead of Gemini?
// Clarification questions are handled separately by the caller (they're safe:
// no action is taken). This gate is only for executable plans.
export function routerMayLead(output: RouterOutput, ctx: RouterContext): boolean {
  if (output.needs_clarification) return false;
  if (output.intent === "none" || output.intent === "") return false;
  if (output.steps.length === 0 || output.steps.length > MAX_TOOL_CALLS) return false;
  const allowed = leadTools();
  for (const step of output.steps) {
    const tool = step.tool as AgentToolName;
    if (!allowed.has(tool)) return false;
    if (ctx.discordConnected === false && tool.startsWith("discord_")) return false;
    if (ctx.plan === "free" && PREMIUM_TOOLS.has(tool)) return false;
  }
  return true;
}

// Clarification responses are always safe to surface — nothing executes.
export function routerClarification(output: RouterOutput): string | null {
  if (!output.needs_clarification || !output.clarifying_question) return null;
  return output.clarifying_question;
}

export function routerToAgentPlan(output: RouterOutput, prompt: string): AgentPlan | null {
  if (output.steps.length === 0) return null;
  const summary =
    output.steps
      .map((s) => s.label)
      .join(" → ")
      .slice(0, 300) || `Run ${output.intent}`;
  return { type: "plan", prompt, summary, steps: output.steps };
}
