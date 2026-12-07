// Runner-computed run memory. The fine-tuned model was trained before todos/scratchpad/parallel
// calls existed, so it never emits those fields — but the runner has ground truth the model never
// did: which steps ran, which IDs resolved, what is still queued. These helpers derive the memory
// mechanically so every turn (and the UI/critic) sees accurate state regardless of model behavior.

import type { AgentTodos } from "./agent.ts";

const TODO_LIST_MAX = 20;
const TODO_ITEM_MAX = 200;
const SCRATCHPAD_MAX = 2000;
const FACTS_PER_TOOL_MAX = 15;

interface LabeledStep {
  label?: string;
  ok?: boolean;
}

interface LabeledCall {
  label?: string;
}

const todoItem = (label: string | undefined) =>
  typeof label === "string" && label.trim() ? label.trim().slice(0, TODO_ITEM_MAX) : "";

// The todo list is a pure function of run state: finished steps are done, queued plan steps are
// remaining, failed steps are blocked. Model-written todos are ignored — this is always accurate.
export function deriveTodos(steps: LabeledStep[], queue: LabeledCall[]): AgentTodos {
  const done = steps.filter((s) => s.ok).map((s) => todoItem(s.label)).filter(Boolean).slice(-TODO_LIST_MAX);
  const blocked = steps.filter((s) => s.ok === false).map((s) => todoItem(s.label)).filter(Boolean).slice(-TODO_LIST_MAX);
  const remaining = queue.map((c) => todoItem(c.label)).filter(Boolean).slice(0, TODO_LIST_MAX);
  return { done, remaining, blocked };
}

// ---- scratchpad facts ------------------------------------------------------------------------------------
//
// Tool outputs are raw (minimized) Discord API JSON, optionally followed by a "\n[verify] ..." line.
// We pull durable name→ID facts out of read/create results so later turns can reference resolved
// entities without re-looking them up. Facts are plain "kind \"name\" = id" lines.

const cleanName = (value: unknown): string =>
  typeof value === "string" ? value.replace(/["\n\r]/g, " ").trim().slice(0, 60) : "";

const cleanId = (value: unknown): string =>
  typeof value === "string" && /^\d{5,25}$/.test(value) ? value : "";

// Parses the tool output back into JSON. The runner appends "\n[verify] ..." notes after the JSON,
// so a plain JSON.parse fails — strip everything from the first "\n[verify]" onward, then parse.
function parseToolJson(output: string): unknown {
  const cut = output.indexOf("\n[verify]");
  const body = (cut >= 0 ? output.slice(0, cut) : output).trim();
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function entityFacts(tool: string, data: unknown): string[] {
  const facts: string[] = [];
  if (tool === "discord_get_guild" && isRecord(data)) {
    const name = cleanName(data.name);
    const id = cleanId(data.id);
    if (name && id) facts.push(`server "${name}" = ${id}`);
    return facts;
  }
  if (tool === "discord_list_channels" && Array.isArray(data)) {
    for (const item of data.slice(0, FACTS_PER_TOOL_MAX)) {
      if (!isRecord(item)) continue;
      const name = cleanName(item.name);
      const id = cleanId(item.id);
      if (name && id) facts.push(`channel "#${name}" = ${id}`);
    }
    return facts;
  }
  if (tool === "discord_list_roles" && Array.isArray(data)) {
    for (const item of data.slice(0, FACTS_PER_TOOL_MAX)) {
      if (!isRecord(item)) continue;
      const name = cleanName(item.name);
      const id = cleanId(item.id);
      if (name && id) facts.push(`role "${name}" = ${id}`);
    }
    return facts;
  }
  if (
    (tool === "discord_create_channel" || tool === "discord_edit_channel") &&
    isRecord(data)
  ) {
    const name = cleanName(data.name);
    const id = cleanId(data.id);
    if (name && id) facts.push(`channel "#${name}" = ${id}`);
    return facts;
  }
  if ((tool === "discord_create_role" || tool === "discord_edit_role") && isRecord(data)) {
    const name = cleanName(data.name);
    const id = cleanId(data.id);
    if (name && id) facts.push(`role "${name}" = ${id}`);
    return facts;
  }
  return facts;
}

// Facts worth remembering from one successful tool result. Empty for tools whose output is
// ephemeral content (messages read, web pages, command output) rather than durable IDs.
export function extractFacts(tool: string, ok: boolean, output: string): string[] {
  if (!ok || !tool.startsWith("discord_")) return [];
  const data = parseToolJson(output);
  if (data === null) return [];
  return entityFacts(tool, data);
}

// Merges new facts into the scratchpad: dedupes identical lines (keeping the newest occurrence so a
// re-created entity wins), then caps total size by dropping the oldest lines.
export function mergeScratchpad(existing: string | undefined, facts: string[]): string {
  const lines = (existing ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  for (const fact of facts) {
    const idx = lines.indexOf(fact);
    if (idx >= 0) lines.splice(idx, 1);
    lines.push(fact);
  }
  while (lines.join("\n").length > SCRATCHPAD_MAX && lines.length > 1) lines.shift();
  return lines.join("\n").slice(-SCRATCHPAD_MAX);
}
