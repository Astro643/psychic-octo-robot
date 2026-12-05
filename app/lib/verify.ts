// End-of-run critic: before a run is marked completed, a second model call checks the draft answer
// against what was actually asked and done. This catches the two failures a step-by-step agent makes
// quietly — declaring victory with steps still remaining, and answering a different question than the
// one asked. A "gap" verdict sends the run back to work (bounded retries in runner.ts); any failure of
// the critic itself fails open, so a flaky endpoint can never block a finished run.
import { modalGenerateJson, modalLlmEnabled } from "./modal-llm.ts";
import type { AgentTodos } from "./agent.ts";

export const MAX_CRITIC_RETRIES = 2;

export interface CriticStep {
  tool: string;
  label: string;
  ok: boolean;
}

export interface CriticInput {
  request: string;
  summary: string;
  todos?: AgentTodos | null;
  steps: CriticStep[];
  answer: string;
}

export interface CriticVerdict {
  verdict: "pass" | "gap";
  missing: string[];
  // The critic may tighten the wording of the final answer; empty means keep the original.
  answer?: string;
}

const CRITIC_SYSTEM = `You are the reviewer for an automated Discord-server agent. You are given the user's request, the plan summary, the task list, every tool step that ran (with success/failure), and the agent's draft final answer.

Decide whether the request was actually fulfilled:
- "pass" when the steps done match what was asked, or when the answer honestly explains why something could not be done (rejected approval, missing permissions, tool failure).
- "gap" when requested work was skipped, left in "remaining" without explanation, or the answer claims something the steps do not show.

Return exactly one JSON object: {"verdict":"pass"|"gap","missing":[string],"answer":string}
- missing: short phrases naming each unfulfilled part (empty when passing).
- answer: the final user-facing answer. Keep the draft's wording unless it overclaims; you may tighten it, never invent new claims.`;

export function parseCriticVerdict(input: unknown): CriticVerdict | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const value = input as { verdict?: unknown; missing?: unknown; answer?: unknown };
  if (value.verdict !== "pass" && value.verdict !== "gap") return null;
  const missing = Array.isArray(value.missing)
    ? value.missing.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map((s) => s.trim().slice(0, 200)).slice(0, 10)
    : [];
  const answer = typeof value.answer === "string" && value.answer.trim() ? value.answer.trim().slice(0, 4000) : undefined;
  return { verdict: value.verdict, missing, answer };
}

// Returns null when the critic is disabled, unavailable, or produces anything unusable — callers treat
// null as "no objection" and let the run finish normally.
export async function critiqueRun(input: CriticInput): Promise<CriticVerdict | null> {
  if (process.env.AGENT_CRITIC === "off" || !modalLlmEnabled()) return null;
  const steps = input.steps.slice(-24).map((step) => ({ tool: step.tool, label: step.label.slice(0, 120), ok: step.ok }));
  try {
    const raw = await modalGenerateJson<unknown>(
      JSON.stringify({
        request: input.request.slice(0, 2000),
        summary: input.summary.slice(0, 1000),
        todos: input.todos ?? null,
        steps,
        draft_answer: input.answer.slice(0, 3000),
      }),
      CRITIC_SYSTEM,
    );
    return parseCriticVerdict(raw);
  } catch (error) {
    console.warn("[critic] review failed; allowing run to finish:", error);
    return null;
  }
}
