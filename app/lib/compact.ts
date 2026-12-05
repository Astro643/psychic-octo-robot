// Context compaction for long agent runs.
//
// Every tool exchange appends two messages and tool outputs can be thousands of characters; a 12-step run
// can push ~100k characters into the model's context, where stale Discord dumps crowd out the actual task.
// Once the conversation passes COMPACT_THRESHOLD chars, everything older than the most recent messages is
// clipped to a short prefix. The durable facts survive in the run's scratchpad and todos (see agent.ts),
// which are injected separately and never compacted. This is deterministic — no extra model call, no
// latency, and the result is just another persisted state shape, so restarts behave identically.
import type { AgentMessage } from "./agent.ts";

// ~48k chars ≈ 12k tokens — comfortably inside a small model's context while leaving room for the system
// prompt, tool guide and knowledge facts.
export const COMPACT_THRESHOLD = 48_000;
// The last few exchanges stay verbatim: they are what the next decision is actually based on.
export const COMPACT_KEEP_RECENT = 8;
// Older tool/assistant contents keep this much; the marker tells the model the rest was dropped on purpose.
export const COMPACT_CLIP = 1_200;
const COMPACTED_MARK = "\n…[older output compacted]";

export function messagesChars(messages: AgentMessage[]): number {
  let total = 0;
  for (const message of messages) total += message.content.length;
  return total;
}

// Returns a new message list with old bulky contents clipped, or the same list when nothing needs compacting.
// User messages are never touched: the request and any clarifications are the run's reason to exist.
export function compactMessages(
  messages: AgentMessage[],
  opts?: { threshold?: number; keepRecent?: number; clip?: number },
): AgentMessage[] {
  const threshold = opts?.threshold ?? COMPACT_THRESHOLD;
  const keepRecent = opts?.keepRecent ?? COMPACT_KEEP_RECENT;
  const clip = opts?.clip ?? COMPACT_CLIP;
  if (messagesChars(messages) <= threshold) return messages;

  const cutoff = Math.max(0, messages.length - keepRecent);
  let changed = false;
  const compacted = messages.map((message, index) => {
    if (index >= cutoff || message.role === "user") return message;
    const content = message.content.length <= clip ? message.content : message.content.slice(0, clip) + COMPACTED_MARK;
    if (content === message.content) return message;
    changed = true;
    return { ...message, content };
  });
  return changed ? compacted : messages;
}
