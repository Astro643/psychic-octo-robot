// Checks a model-written plan against the real server before the person ever sees it.
//
// The instant lane resolves names itself, so its IDs are real by construction. A plan written by a model is
// different: it can contain an ID that looks right and exists nowhere. Rather than let a Discord API error appear
// halfway through a run, every channel and role reference is checked against the live server and a plan with an
// unknown one is turned back into a plain question. Member IDs are not checked (only the first 100 members are
// known), but the Discord API itself rejects an ID that is not in the server.
import type { GuildEntities } from "./fastlane.ts"
import type { AgentToolCall } from "./agent-tools.ts"

export interface UnknownReference {
  step: number
  tool: string
  kind: "channel" | "role"
  id: string
}

export function findUnknownReferences(steps: AgentToolCall[], entities: GuildEntities): UnknownReference[] {
  const channels = new Set(entities.channels.map((c) => c.id))
  const roles = new Set(entities.roles.map((r) => r.id))
  const problems: UnknownReference[] = []
  steps.forEach((step, index) => {
    const args = (step.arguments ?? {}) as Record<string, unknown>
    const check = (kind: "channel" | "role", value: unknown) => {
      if (typeof value !== "string" || !value) return
      const known = kind === "channel" ? channels : roles
      if (!known.has(value)) problems.push({ step: index + 1, tool: step.tool, kind, id: value })
    }
    check("channel", args.channel_id)
    check("role", args.role_id)
    if (step.tool === "discord_set_channel_permission" || step.tool === "discord_delete_channel_permission") {
      if (args.target_type === "role") check("role", args.target_id)
    }
  })
  return problems
}

export function unknownReferenceMessage(problems: UnknownReference[]): string {
  const lines = problems.slice(0, 4).map((p) => `step ${p.step} refers to a ${p.kind} (${p.id}) that is not in your server`)
  return (
    `I couldn't turn that into a safe plan: ${lines.join("; ")}. ` +
    "Tell me the exact channel or role name as it appears in Discord (or paste its ID), and I'll try again."
  )
}

// id -> readable name, for approval cards.
export function nameMap(entities: GuildEntities): Record<string, string> {
  const names: Record<string, string> = {}
  for (const c of entities.channels) names[c.id] = `#${c.name}`
  for (const r of entities.roles) names[r.id] = `role ${r.name}`
  for (const m of entities.members) names[m.id] = `@${m.name}`
  for (const b of entities.bans) names[b.id] ??= `@${b.name} (banned)`
  return names
}
