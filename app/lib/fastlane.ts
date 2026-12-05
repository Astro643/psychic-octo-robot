// Deterministic fast lane: for high-confidence intents, build the agent plan
// in code instead of asking a model. No LLM call, no hallucinated IDs — entity
// names are resolved against the live guild (channels/roles/members/bans
// fetched from the Discord API). Anything ambiguous or unparseable returns
// null and falls through to the model cascade.
//
// Multi-step: prompts are first tried as a single action; if that fails the
// text is split into clauses ("and"/"then"/",") and each clause is
// classified + parsed independently. ALL clauses must parse cleanly or the
// whole prompt falls through — partial plans are never emitted.

import { classifyIntent } from "./intent.ts";
import type { AgentPlan } from "./agent.ts";
import type { AgentToolCall } from "./agent-tools.ts";

export const FASTLANE_MIN_CONFIDENCE = 0.9;
// Per-intent execution thresholds. Read-only inspection can run lower —
// a wrong read costs nothing; writes (ban, delete, send) stay strict.
export const FASTLANE_THRESHOLDS: Record<string, number> = {
  inspection: 0.8,
  messaging: 0.9,
  channel_management: 0.9,
  role_management: 0.9,
  moderation: 0.92,
};
export function fastlaneThreshold(intent: string): number {
  return FASTLANE_THRESHOLDS[intent] ?? FASTLANE_MIN_CONFIDENCE;
}

// Shared conjunction detector — a prompt containing these may be multi-step.
export const HAS_CONJUNCTION = /\b(?:and|then|also)\b|,/i;

// Text inside double quotes is the person's message, not instructions: "rules and regs, please" must not be read as
// two actions. Quoted spans are blanked out (same length, so positions still line up) before looking for "and",
// "then", "also" or a comma. Single quotes are not treated as quotes, since an apostrophe would pair with a later
// one and hide a real "and" in between; an odd number of double quotes means no masking at all.
export function maskQuotes(text: string): string {
  const marks = text.match(/["“”]/g)?.length ?? 0;
  if (marks === 0 || marks % 2 === 1) return text;
  return text.replace(/"[^"]*"|“[^”]*”/g, (span) => "_".repeat(span.length));
}

export function hasConjunction(prompt: string): boolean {
  return HAS_CONJUNCTION.test(maskQuotes(prompt));
}

// Splits a prompt into its separate actions, outside of quotes.
export function splitClauses(prompt: string): string[] {
  const masked = maskQuotes(prompt);
  const parts: string[] = [];
  let last = 0;
  for (const m of masked.matchAll(/\s+(?:and\s+then|and|then|also)\s+|,\s*/gi)) {
    parts.push(prompt.slice(last, m.index));
    last = m.index + m[0].length;
  }
  parts.push(prompt.slice(last));
  return parts.map((part) => part.trim()).filter(Boolean);
}
// Clause-level confidence can be a bit lower: each fragment is shorter and
// the all-or-nothing rule means a wrong clause kills the whole plan anyway.
const CLAUSE_MIN_CONFIDENCE = 0.85;
const MAX_FASTLANE_STEPS = 4;

// Intents the fast lane can execute deterministically.
export const FASTLANE_INTENTS = new Set([
  "inspection",
  "channel_management",
  "messaging",
  "role_management",
  "moderation",
]);

export interface GuildEntities {
  channels: { id: string; name: string; type: number }[];
  roles: { id: string; name: string }[];
  members: { id: string; name: string }[];
  bans: { id: string; name: string }[];
}

const entityCache = new Map<string, { at: number; entities: GuildEntities }>();
const ENTITY_TTL_MS = 60_000;

// Fetches the guild's channels, roles, bans and (up to 100) members for
// name→ID resolution. Returns null on any failure — the fast lane declines.
export async function fetchGuildEntities(guildId: string): Promise<GuildEntities | null> {
  const token = process.env.DISCORD_TOKEN;
  if (!token || !/^\d{17,20}$/.test(guildId)) return null;
  const hit = entityCache.get(guildId);
  if (hit && Date.now() - hit.at < ENTITY_TTL_MS) return hit.entities;
  const get = async (path: string) => {
    const res = await fetch(`https://discord.com/api/v10${path}`, {
      headers: { Authorization: `Bot ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Discord API ${res.status}`);
    return res.json();
  };
  try {
    // Channels and roles are required. Members need the privileged Server Members intent and bans need the Ban
    // Members permission, so a refusal there must not throw away the rest: those lists are simply empty, and
    // moderation prompts then fall through to the model instead of the whole fast lane switching off.
    const optional = (path: string) => get(path).catch(() => []);
    const [channels, roles, members, bans] = await Promise.all([
      get(`/guilds/${guildId}/channels`),
      get(`/guilds/${guildId}/roles`),
      optional(`/guilds/${guildId}/members?limit=100`),
      optional(`/guilds/${guildId}/bans?limit=1000`),
    ]);
    const entities: GuildEntities = {
      channels: (channels as { id: string; name?: string; type: number }[])
        .filter((c) => typeof c.name === "string")
        .map((c) => ({ id: c.id, name: c.name as string, type: c.type })),
      roles: (roles as { id: string; name?: string }[])
        .filter((r) => typeof r.name === "string" && r.name !== "@everyone")
        .map((r) => ({ id: r.id, name: r.name as string })),
      members: (members as { user?: { id?: string; username?: string; global_name?: string }; nick?: string | null }[])
        .map((m) => ({
          id: m.user?.id ?? "",
          name: m.nick || m.user?.global_name || m.user?.username || "",
        }))
        .filter((m) => m.id && m.name),
      bans: (bans as { user?: { id?: string; username?: string } }[])
        .map((b) => ({ id: b.user?.id ?? "", name: b.user?.username ?? "" }))
        .filter((b) => b.id && b.name),
    };
    entityCache.set(guildId, { at: Date.now(), entities });
    return entities;
  } catch (error) {
    console.warn("[fastlane] guild entity fetch failed:", error);
    return null;
  }
}

// One member's display name, for approval cards. fetchGuildEntities only knows the first 100 members, so a kick or ban
// of anyone else would otherwise show a bare ID. Best effort: null on any failure.
export async function fetchMemberName(guildId: string, userId: string): Promise<string | null> {
  const token = process.env.DISCORD_TOKEN;
  if (!token || !/^\d{17,20}$/.test(guildId) || !/^\d{17,20}$/.test(userId)) return null;
  try {
    const res = await fetch(`https://discord.com/api/v10/guilds/${guildId}/members/${userId}`, {
      headers: { Authorization: `Bot ${token}` },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    const m = (await res.json()) as { user?: { username?: string; global_name?: string }; nick?: string | null };
    return m.nick || m.user?.global_name || m.user?.username || null;
  } catch {
    return null;
  }
}

// ---------- helpers ----------

const SNOWFLAKE = /^\d{17,20}$/;
const MENTION = /^<@!?(\d{17,20})>$/;

type EntityKind = keyof Pick<GuildEntities, "channels" | "roles" | "members" | "bans">;

function lower(text: string): string {
  return text.toLowerCase();
}

// The parsers match on lowercased text, but anything that becomes a VALUE (a message, a role or channel name, a
// topic) must keep the person's own capitalization: "Welcome!" must not be posted as "welcome!". `value` is a piece
// of the lowercased text `t`; this returns the same piece of the original `orig`. When the two cannot be lined
// up it returns null, and the caller hands the request to the model instead of changing the person's words.
function original(orig: string, t: string, value: string, from = 0): string | null {
  if (orig.length !== t.length) return null;
  const at = t.indexOf(value, from);
  return at < 0 ? null : orig.slice(at, at + value.length);
}

// Resolve a channel/role/member/ban name or raw ID/mention to an ID.
// Returns the ID, or null when missing/ambiguous. Never guesses.
// `exactOnly` is for actions that cannot be undone (ban, kick, delete): a substring match is a guess, and for
// members only the first 100 are known, so a unique partial hit could be the wrong person.
function resolveEntity(kind: EntityKind, raw: string, entities: GuildEntities, exactOnly = false): string | null {
  const mention = MENTION.exec(raw.trim());
  if (mention) return mention[1];
  if (SNOWFLAKE.test(raw.trim())) return raw.trim();
  const wanted = raw.trim().replace(/^#/, "").replace(/^@/, "").toLowerCase();
  if (!wanted) return null;
  const list = entities[kind];
  const exact = list.filter((e) => e.name.toLowerCase() === wanted);
  if (exact.length === 1) return exact[0].id;
  if (exact.length > 1) return null; // ambiguous — let the model ask
  if (exactOnly) return null;
  const partial = list.filter((e) => e.name.toLowerCase().includes(wanted));
  return partial.length === 1 ? partial[0].id : null;
}

interface ClauseResult {
  summary: string;
  steps: AgentToolCall[];
}

function step(tool: AgentToolCall["tool"], label: string, args: Record<string, unknown>): AgentToolCall {
  return { tool, label, arguments: args };
}

function clause(summary: string, steps: AgentToolCall[]): ClauseResult {
  return { summary, steps };
}

// ---------- slot grammars (each: lowercased text + entities → steps|null) ----------

function parseInspection(t: string): ClauseResult {
  if (/\b(role|roles|mod|vip|permission)/.test(t)) {
    return clause("List server roles", [step("discord_list_roles", "List server roles", {})]);
  }
  if (/\b(member|members|who|people|user|users|online)/.test(t)) {
    return clause("List server members", [step("discord_list_members", "List server members", {})]);
  }
  if (/\b(channel|channels|category|categories)/.test(t)) {
    return clause("List channels", [step("discord_list_channels", "List channels", {})]);
  }
  return clause("Inspect the server", [step("discord_get_guild", "Inspect the server", {})]);
}

const CHANNEL_NAME = "([\\w-]{1,90})";

function parseChannelManagement(t: string, entities: GuildEntities | null, orig = t): ClauseResult | null {
  // create: "create/make/add (a|an) (new) (text|voice|category|forum)? channel (called|named|as) name" or "... channel #name".
  // The name must be introduced by called/named/as or a #, and must be the end of the sentence: otherwise
  // "create a channel for announcements" would make a channel called "for", and "called gaming lounge" one called
  // "gaming". Anything that does not fit cleanly goes to the model, which can ask.
  const m0 = new RegExp(
    `(?:create|make|add|set ?up)\\s+(?:a\\s+|an\\s+|the\\s+)?(?:new\\s+)?(?:(text|voice|category|forum)\\s+)?channel\\s+(?:(?:called|named)\\s+(?:as\\s+)?|as\\s+|#)#?${CHANNEL_NAME}\\s*[.!]?\\s*$`,
    "i",
  ).exec(t);
  if (m0) {
    const name = original(orig, t, m0[2], m0.index);
    if (!name) return null;
    const typeWord = (m0[1] ?? "text").toLowerCase();
    return clause(`Create a ${typeWord} channel #${name}`, [
      step("discord_create_channel", `Create #${name}`, { name, type: typeWord }),
    ]);
  }
  let m: RegExpExecArray | null;
  if (!entities) return null;
  // rename: "rename #old (channel) to #new"
  m = new RegExp(`rename\\s+(?:the\\s+|channel\\s+)?#?${CHANNEL_NAME}\\s*(?:channel\\s+)?(?:to|as)\\s+#?${CHANNEL_NAME}`, "i").exec(t);
  if (m) {
    const oldId = resolveEntity("channels", m[1], entities);
    const newName = original(orig, t, m[2], m.index);
    if (!oldId || !newName) return null;
    return clause(`Rename channel to #${newName}`, [
      step("discord_edit_channel", `Rename to #${newName}`, { channel_id: oldId, name: newName }),
    ]);
  }
  // topic: "set/change/update the topic of #x to Y" / "set #x topic to Y"
  m = new RegExp(
    `(?:set|change|update)\\s+(?:the\\s+)?topic\\s+(?:of|for)\\s+#?${CHANNEL_NAME}\\s+(?:to|as)\\s+(.+)`,
    "i",
  ).exec(t) ?? new RegExp(`#?${CHANNEL_NAME}\\s+topic\\s+(?:to|as)\\s+(.+)`, "i").exec(t);
  if (m) {
    const chanRaw = m[1];
    const topicLower = m[2].replace(/[.\s]+$/, "").trim();
    const topic = original(orig, t, topicLower, m.index);
    const id = resolveEntity("channels", chanRaw, entities);
    if (!id || !topic || topic.length > 1024) return null;
    return clause(`Set topic of #${chanRaw}`, [
      step("discord_edit_channel", `Topic #${chanRaw}`, { channel_id: id, topic }),
    ]);
  }
  // delete: "delete (the) #name channel" / "delete channel #name"
  m = new RegExp(`(?:delete|remove)\\s+(?:the\\s+)?(?:channel\\s+)?#?${CHANNEL_NAME}\\s*(?:channel)?`, "i").exec(t);
  if (m && /channel|#/.test(t)) {
    const id = resolveEntity("channels", m[1], entities, true);
    if (!id) return null;
    return clause(`Delete channel #${m[1]}`, [
      step("discord_delete_channel", `Delete #${m[1]}`, { channel_id: id }),
    ]);
  }
  return null;
}

function parseMessaging(t: string, entities: GuildEntities | null, orig = t): ClauseResult | null {
  // read messages: "read/check (the) messages (in|from) #channel"
  let m = /(?:read|check|show|see|get)\s+(?:the\s+|recent\s+|last\s+)?messages?\s+(?:in|from|of)?\s*#?([\w-]+)/i.exec(t);
  if (m) {
    if (!entities) return null;
    const id = resolveEntity("channels", m[1], entities);
    if (!id) return null;
    return clause(`Read recent messages in #${m[1]}`, [
      step("discord_read_messages", `Read #${m[1]}`, { channel_id: id }),
    ]);
  }
  // send: "send|post|say|tell|drop|announce|share <content> (in|to) #channel"
  m = /(?:send|post|say|tell|drop|announce|share|message)\b(.*)/i.exec(t);
  if (!m) return null;
  let rest = m[1].trim();
  if (!rest) return null;
  // channel ref: prefer a trailing "in/to #name" or "#name", else a #token
  // anywhere, else "in/to <name>" at the end.
  let channelName: string | null = null;
  let chanMatch = /(?:\s+(?:in|to|into|on)\s+)?#([\w-]+)\s*$/i.exec(rest);
  if (chanMatch) {
    channelName = chanMatch[1];
    rest = rest.slice(0, chanMatch.index).trim();
  } else {
    chanMatch = /#([\w-]+)/.exec(rest);
    if (chanMatch) {
      channelName = chanMatch[1];
      rest = (rest.slice(0, chanMatch.index) + " " + rest.slice(chanMatch.index + chanMatch[0].length)).trim();
    } else {
      chanMatch = /\b(?:in|to|into)\s+(?:the\s+)?(?:channel\s+)?#?([\w-]+)\s*$/i.exec(rest);
      if (chanMatch) {
        channelName = chanMatch[1];
        rest = rest.slice(0, chanMatch.index).trim();
      }
    }
  }
  if (!channelName || !entities) return null;
  const channelId = resolveEntity("channels", channelName, entities);
  if (!channelId) return null;
  // strip leading filler: "a message to/that", "to everyone", "that says", quotes
  let content = rest
    .replace(/\s+/g, " ")
    .replace(/^(?:a|an|the)\s+message\s+(?:(?:in|to|into|on|that|saying|which says)\s+)?/i, "")
    .replace(/^message\s+(?:(?:in|to|into|on|that|saying|which says)\s+)?/i, "")
    .replace(/^(?:to|for)\s+(?:everyone|everybody|all|the\s+server|the\s+chat)\s*/i, "")
    .replace(/^(?:that|which)\s+(?:says|say|saying)\s*/i, "")
    .replace(/^(?:that|:)\s*/, "")
    .replace(/^["'`]+|["'`]+$/g, "")
    .trim();
  if (!content || content.length > 2000) return null;
  // `content` was cut from the lowercased text; take the same words from what the person actually typed.
  const exact = original(orig, t, content);
  if (!exact) return null;
  content = exact;
  return clause(`Send a message to #${channelName}`, [
    step("discord_send_message", `Message #${channelName}`, { channel_id: channelId, content }),
  ]);
}

function parseRoleManagement(t: string, entities: GuildEntities | null, orig = t): ClauseResult | null {
  // rename role: "rename (the) X role to Y"
  let m = /rename\s+(?:the\s+)?([\w -]{1,60}?)\s+role\s+(?:to|as)\s+([\w -]{1,60})/i.exec(t);
  if (m) {
    if (!entities) return null;
    const roleId = resolveEntity("roles", m[1], entities);
    const newNameLower = m[2].replace(/\s*role\s*$/, "").trim();
    const newName = original(orig, t, newNameLower, m.index);
    if (!roleId || !newName) return null;
    return clause(`Rename role to ${newName}`, [
      step("discord_edit_role", `Rename role`, { role_id: roleId, name: newName }),
    ]);
  }
  // delete role: "delete/remove (the) X role"
  m = /(?:delete|remove)\s+(?:the\s+)?([\w -]{1,60}?)\s+role\b/i.exec(t);
  if (m && !/\bfrom\b/.test(t)) {
    if (!entities) return null;
    const roleId = resolveEntity("roles", m[1], entities, true);
    if (!roleId) return null;
    return clause(`Delete role ${m[1]}`, [
      step("discord_delete_role", `Delete role`, { role_id: roleId }),
    ]);
  }
  // create role: "create/make (a|an) (new) role (called|named) X"
  // The name must follow called/named/as and end the sentence; "create a role for moderators" is left to the model.
  m = /(?:create|make)\s+(?:a\s+|an\s+|the\s+)?(?:new\s+)?role\s+(?:(?:called|named)\s+(?:as\s+)?|as\s+)([\w -]{1,80}?)\s*[.!]?\s*$/i.exec(t);
  if (m) {
    const nameLower = m[1].replace(/\s*role\s*$/, "").trim();
    const name = nameLower && original(orig, t, nameLower, m.index);
    if (!name) return null;
    return clause(`Create role ${name}`, [
      step("discord_create_role", `Create role ${name}`, { name }),
    ]);
  }
  if (!entities) return null;
  // assign: "give|add @user the X role" / "give @user role X"
  m = /(?:give|add|assign)\s+(?:the\s+)?(<@!?\d{17,20}>|@?[\w.-]+|\d{17,20})\s+(?:the\s+|a\s+|an\s+)?([\w -]{1,60}?)\s+role\b/i.exec(t);
  if (!m) return null;
  const userId = resolveEntity("members", m[1], entities);
  const roleId = resolveEntity("roles", m[2], entities);
  if (!userId || !roleId) return null;
  return clause(`Add role to member`, [
    step("discord_add_member_role", "Add role", { user_id: userId, role_id: roleId }),
  ]);
}

function parseModeration(t: string, entities: GuildEntities | null): ClauseResult | null {
  const m = /\b(ban|kick|unban)\b\s*(?:the\s+|user\s+|member\s+)?(<@!?\d{17,20}>|@?[\w.-]+|\d{17,20})/i.exec(t);
  if (!m) return null;
  const action = m[1].toLowerCase();
  const raw = m[2];
  if (!entities) return null;
  // unban resolves against the ban list (banned users aren't members)
  const kind: EntityKind = action === "unban" ? "bans" : "members";
  const userId = resolveEntity(kind, raw, entities, true);
  if (!userId) return null;
  const tool = action === "ban" ? "discord_ban_member" : action === "kick" ? "discord_kick_member" : "discord_unban_member";
  const args: Record<string, unknown> = { user_id: userId };
  if (action === "ban") args.delete_message_seconds = 0;
  return clause(`${action[0].toUpperCase() + action.slice(1)} member`, [
    step(tool, `${action} member`, args),
  ]);
}

// ---------- entry ----------

function parseByIntent(
  text: string,
  intent: string,
  entities: GuildEntities | null,
): ClauseResult | null {
  const t = lower(text);
  switch (intent) {
    case "inspection":
      return parseInspection(t);
    case "channel_management":
      return parseChannelManagement(t, entities, text);
    case "messaging":
      return parseMessaging(t, entities, text);
    case "role_management":
      return parseRoleManagement(t, entities, text);
    case "moderation":
      return parseModeration(t, entities);
    default:
      return null;
  }
}

// discord_other means "Discord-ish but the classifier couldn't pick an
// action". Rather than giving up, try each slot grammar in probability
// order — a grammar match is itself strong evidence, so a low floor is
// enough. inspection is excluded: its catch-all would match anything.
const DISCORD_OTHER_FLOOR = 0.05;
const DISCORD_OTHER_ORDER = ["messaging", "channel_management", "role_management", "moderation"] as const;

function parseDiscordOther(text: string, entities: GuildEntities | null): ClauseResult | null {
  const ci = classifyIntent(text);
  const ranked = [...DISCORD_OTHER_ORDER].sort(
    (a, b) => (ci.probabilities[b] ?? 0) - (ci.probabilities[a] ?? 0),
  );
  for (const intent of ranked) {
    if ((ci.probabilities[intent] ?? 0) < DISCORD_OTHER_FLOOR) break;
    const parsed = parseByIntent(text, intent, entities);
    if (parsed) return parsed;
  }
  return null;
}

// Returns a complete AgentPlan for high-confidence, slot-clean intents —
// single or multi-step; null means "not mine" → model cascade.
//
// Conjunction rule: a prompt containing "and"/"then"/"also"/"," may ONLY
// produce a multi-step plan — every clause must parse. This prevents a
// single-action grammar from silently dropping trailing clauses
// ("ban X and kick Y" must never emit just the ban).
export async function fastLanePlan(
  prompt: string,
  intent: string,
  confidence: number,
  entities: GuildEntities | null,
): Promise<AgentPlan | null> {
  const hasMultiple = hasConjunction(prompt);

  // Single action — only when there's no conjunction to drop. discord_other
  // skips the confidence gate entirely and gets the ranked-grammar shot;
  // other intents still need their per-intent threshold.
  if (!hasMultiple) {
    if (intent === "discord_other") {
      const alt = parseDiscordOther(prompt, entities);
      if (alt) {
        return { type: "plan", prompt, summary: alt.summary, steps: alt.steps };
      }
      return null;
    }
    if (confidence < fastlaneThreshold(intent)) return null;
    const single = parseByIntent(prompt, intent, entities);
    if (single) {
      return { type: "plan", prompt, summary: single.summary, steps: single.steps };
    }
    return null;
  }

  // Multi-step: split into clauses and require EVERY clause to parse as a
  // fast-lane intent. All-or-nothing — never emit a partial plan.
  const clauses = splitClauses(prompt);
  if (clauses.length < 2 || clauses.length > MAX_FASTLANE_STEPS) return null;

  const results: ClauseResult[] = [];
  for (const clauseText of clauses) {
    const ci = classifyIntent(clauseText);
    let parsed: ClauseResult | null = null;
    if (FASTLANE_INTENTS.has(ci.label) && ci.confidence >= CLAUSE_MIN_CONFIDENCE) {
      parsed = parseByIntent(clauseText, ci.label, entities);
    }
    // Clauses the classifier couldn't place (discord_other, low confidence)
    // still get a shot at the slot grammars — same ranked fallback as above.
    parsed ??= parseDiscordOther(clauseText, entities);
    if (!parsed) return null;
    results.push(parsed);
  }
  const steps = results.flatMap((r) => r.steps);
  if (steps.length > MAX_FASTLANE_STEPS || steps.length === 0) return null;
  return {
    type: "plan",
    prompt,
    summary: results.map((r) => r.summary).join("; "),
    steps,
  };
}
