// The prompt coach: teaches how to word a request before it is run. Nothing here executes anything.
//
// analyzePrompt() is a pure check of the wording itself: is there a target, are names exact, does the text say what
// to send, will an approval be needed. coachPrompt() adds what Controller would actually do with the draft: how it
// reads the request, and, when the instant "fast lane" can handle it, the exact steps it would plan.
import { classifyIntent } from "./intent.ts"
import { fastLanePlan, fastlaneThreshold, hasConjunction, splitClauses, type GuildEntities } from "./fastlane.ts"
import { MAX_AGENT_TURNS } from "./agent.ts"
import { describeCall } from "./tool-rules.ts"

export type NoteLevel = "good" | "tip" | "warn"
export interface CoachNote {
  level: NoteLevel
  text: string
}

export interface CoachResult {
  notes: CoachNote[]
  // How Controller reads the request.
  reading: { label: string; confident: boolean } | null
  // What the instant lane would run, step by step; null when the request goes to the AI model instead.
  instantPlan: string[] | null
  // Steps that will pause for the person's approval.
  approvals: string[]
}

export const MAX_COACH_CHARS = 1500

const INTENT_NAMES: Record<string, string> = {
  channel_management: "Channel management",
  messaging: "Sending a message",
  role_management: "Role management",
  moderation: "Moderation (kick, ban, unban)",
  permissions: "Permissions",
  inspection: "Looking something up in your server",
  discord_other: "A Discord task",
  web_search: "Web search",
  http_request: "An HTTP request",
  sandbox_exec: "Running a command",
  chat: "A question",
  other: "Something open-ended",
}

const APPROVAL_PATTERNS: [RegExp, string][] = [
  [/\b(?:delete|remove|drop|wipe|nuke)\s+(?:the\s+|a\s+|an\s+|this\s+)?(?:\w+\s+)?channel/i, "Deleting a channel"],
  [/\b(?:delete|remove|drop|wipe)\s+(?:the\s+|a\s+|an\s+|this\s+)?(?:\w+\s+)?role/i, "Deleting a role"],
  [/\bkick\b/i, "Kicking a member"],
  [/\bunban\b/i, "Unbanning a member"],
  [/\bban\b/i, "Banning a member"],
  [/\b(?:permission|permissions)\b/i, "Changing permissions"],
  [/\b(?:give|assign|add|grant|remove|take)\b[^.]*\brole\b/i, "Adding or removing a member's role"],
  [/\b(?:http|https|api request|call the api|webhook)\b|https?:\/\//i, "Making an HTTP request"],
]

const MENTION_ALL = /@(?:everyone|here)\b/i
const VAGUE = /\b(?:stuff|things|whatever|somehow|etc\.?|a few|some of them|anything)\b/i
const BULK_DESTRUCTIVE = /\b(?:delete|remove|kick|ban|wipe|purge)\s+(?:all|every|everyone|everything|all of)\b/i
const CREATE_WITHOUT_NAME = /\b(?:create|make|add|set ?up)\s+(?:a\s+|an\s+|the\s+)?(?:new\s+)?(?:(?:text|voice|category|forum)\s+)?(?:channel|role)\b(?!\s*(?:called|named|as|#))/i
const SEND_VERB = /\b(?:send|post|say|tell|announce|message)\b/i
const HAS_TARGET = /#[\w-]+|<@!?\d{17,20}>|"[^"]+"|'[^']+'|\b\d{17,20}\b|<#\d{17,20}>/
const DANGLING = /\b(?:it|them|those|these|that one|this one)\b/i

// Checks the wording itself. Pure and synchronous.
export function analyzePrompt(draft: string): { notes: CoachNote[]; approvals: string[] } {
  const text = draft.trim()
  const notes: CoachNote[] = []
  const approvals: string[] = []

  if (!text) {
    return { notes: [{ level: "warn", text: "Write what you want done. Start with an action: create, send, delete, ban, list." }], approvals }
  }
  if (text.length > MAX_COACH_CHARS) {
    notes.push({
      level: "warn",
      text: `That is ${text.length} characters. Long requests are harder to follow; split it into separate requests, one goal each.`,
    })
  }
  const words = text.split(/\s+/).length
  if (words < 3) {
    notes.push({
      level: "tip",
      text: "Very short. Say what to act on as well as the action, for example “create a text channel called announcements”.",
    })
  }

  for (const [pattern, label] of APPROVAL_PATTERNS) {
    if (pattern.test(text) && !approvals.includes(label)) approvals.push(label)
  }

  if (MENTION_ALL.test(text)) {
    notes.push({
      level: "warn",
      text: "Controller never pings @everyone, @here or roles in a message. Drop the mention, or post the message and ping people yourself.",
    })
  }
  if (BULK_DESTRUCTIVE.test(text)) {
    notes.push({
      level: "warn",
      text: "Bulk deletes and bans are risky. Name exactly which channels or people, one per step, so each one is approved on its own.",
    })
  }
  if (CREATE_WITHOUT_NAME.test(text)) {
    notes.push({
      level: "tip",
      text: "Say what to call it: “… called announcements”. Without a name Controller has to guess, or hand the request to the AI model.",
    })
  }
  if (SEND_VERB.test(text) && /(?:\bchannel\b|#)/i.test(text) && !/["“”']/.test(text)) {
    notes.push({
      level: "tip",
      text: "Put the exact message in quotes, so it is sent word for word: send “Welcome!” to #general.",
    })
  }
  if (VAGUE.test(text)) {
    notes.push({
      level: "tip",
      text: "Words like “stuff” or “things” leave the agent guessing. Name the exact channels, roles or people.",
    })
  }
  if (DANGLING.test(text) && !HAS_TARGET.test(text)) {
    notes.push({
      level: "tip",
      text: "“It” and “them” need something to point at. Use the real name: the channel, role or member, exactly as it appears in Discord.",
    })
  }

  const clauses = hasConjunction(text) ? splitClauses(text) : [text]
  if (clauses.length > MAX_AGENT_TURNS) {
    notes.push({
      level: "warn",
      text: `That looks like ${clauses.length} actions. One run takes at most ${MAX_AGENT_TURNS} steps; split it into two requests.`,
    })
  } else if (clauses.length > 1) {
    notes.push({
      level: "good",
      text: `${clauses.length} actions detected. They run in the order you wrote them, and any risky one pauses for your approval.`,
    })
  }

  if (HAS_TARGET.test(text)) {
    notes.push({ level: "good", text: "A specific target or exact text is named. That is what makes a request reliable." })
  }
  if (approvals.length) {
    notes.push({
      level: "good",
      text: `Expected: Controller will pause and ask you to approve ${approvals.join(", ").toLowerCase()}. The card shows exactly what will happen.`,
    })
  }
  if (!notes.length && words >= 5) {
    notes.push({ level: "good", text: "Clear and specific." })
  }
  return { notes, approvals }
}

// The wording check plus how Controller would handle the request. Never runs anything.
export async function coachPrompt(draft: string, entities: GuildEntities | null): Promise<CoachResult> {
  const text = draft.trim().slice(0, MAX_COACH_CHARS * 2)
  const { notes, approvals } = analyzePrompt(text)
  if (!text) return { notes, reading: null, instantPlan: null, approvals }

  const intent = classifyIntent(text)
  const threshold = Math.max(fastlaneThreshold(intent.label), 0.6)
  const confident = intent.confidence >= Math.min(threshold, 0.8)
  // A weak guess is not shown as a name: "Looking something up" for a delete request would only mislead.
  const reading = {
    label: confident ? (INTENT_NAMES[intent.label] ?? intent.label.replace(/_/g, " ")) : "unclear",
    confident,
  }

  let instantPlan: string[] | null = null
  try {
    const plan = await fastLanePlan(text, intent.label, intent.confidence, entities)
    if (plan) instantPlan = plan.steps.map((step) => describeCall(step))
  } catch {
    // the coach is advice only; a parser hiccup just means no instant preview
  }

  if (instantPlan) {
    notes.push({
      level: "good",
      text: `This runs on the instant lane: no AI model needed, and every name is matched against your real server. Exactly ${instantPlan.length} step${instantPlan.length === 1 ? "" : "s"}.`,
    })
  } else if (!entities) {
    notes.push({
      level: "tip",
      text: "Connect your Discord server to see exactly how names in this request resolve to real channels, roles and members.",
    })
  } else {
    notes.push({
      level: "tip",
      text: "This one goes to the AI model rather than the instant lane. That is fine for open-ended work; use exact names and quotes if you want it faster and more predictable.",
    })
  }
  return { notes, reading, instantPlan, approvals }
}

// Starting points shown in the welcome guide, grouped by what they teach.
export const EXAMPLE_PROMPTS: { group: string; why: string; prompts: string[] }[] = [
  {
    group: "Safe first tries",
    why: "These only read or add things. Nothing is removed.",
    prompts: [
      "List the channels in my server",
      "Send “Hello from Controller” to #general",
      "Create a text channel called controller-test",
    ],
  },
  {
    group: "Channels and roles",
    why: "Say the type and the exact name.",
    prompts: [
      "Create a voice channel called game-night",
      "Rename the channel old-news to archive",
      "Create a role called Moderators",
    ],
  },
  {
    group: "Things that ask first",
    why: "Anything hard to undo pauses for your approval, with a card showing exactly what will happen.",
    prompts: [
      "Delete the channel controller-test",
      "Kick @username",
      "Remove the role Moderators from @username",
    ],
  },
  {
    group: "Several steps at once",
    why: "Join actions with “and” or “then”. They run in order.",
    prompts: [
      "Create a text channel called rules and send “Please read the rules” to #rules",
    ],
  },
]
