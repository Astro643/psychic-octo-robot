import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import { fastLanePlan, hasConjunction, maskQuotes, splitClauses, type GuildEntities } from "../app/lib/fastlane.ts"
import { findUnknownReferences, nameMap, resolvePlanReferences, unknownReferenceMessage, unresolvedReferenceMessage } from "../app/lib/plan-check.ts"
import { analyzePrompt, coachPrompt, EXAMPLE_PROMPTS } from "../app/lib/prompt-coach.ts"
import { describeCall } from "../app/lib/tool-rules.ts"
import type { AgentToolCall } from "../app/lib/agent-tools.ts"

const entities: GuildEntities = {
  channels: [
    { id: "111111111111111111", name: "general", type: 0 },
    { id: "111111111111111112", name: "rules", type: 0 },
    { id: "111111111111111113", name: "old-news", type: 0 },
  ],
  roles: [
    { id: "222222222222222221", name: "mods" },
    { id: "222222222222222222", name: "Members" },
  ],
  members: [
    { id: "333333333333333331", name: "bobby" },
    { id: "333333333333333332", name: "alice" },
    { id: "333333333333333333", name: "alice2" },
  ],
  bans: [{ id: "444444444444444441", name: "spammer" }],
}

const call = (tool: string, args: Record<string, unknown>) => ({ tool, label: "x", arguments: args }) as AgentToolCall
const args = (plan: { steps: AgentToolCall[] } | null) => plan?.steps.map((s) => `${s.tool}${JSON.stringify(s.arguments)}`).join(" + ") ?? null
// Parser tests force a high confidence so they test the grammar, not the classifier.
const parse = (label: string, prompt: string) => fastLanePlan(prompt, label, 1, entities)

describe("the fast lane keeps the person's own words", () => {
  it("posts a message with its original capitalization and punctuation", async () => {
    assert.equal(args(await parse("messaging", 'send "Welcome To The Server!" to #general')), 'discord_send_message{"channel_id":"111111111111111111","content":"Welcome To The Server!"}')
  })
  it("keeps capitals in role and voice-channel names", async () => {
    assert.equal(args(await parse("role_management", "create a role called Head Moderators")), 'discord_create_role{"name":"Head Moderators"}')
    assert.equal(args(await parse("channel_management", "create a voice channel called Game-Night")), 'discord_create_channel{"name":"Game-Night","type":"voice"}')
  })
  it("does not split a quoted message at an 'and' or a comma inside it", async () => {
    assert.equal(
      args(await parse("messaging", 'say "Rules, regs and more" in #rules')),
      'discord_send_message{"channel_id":"111111111111111112","content":"Rules, regs and more"}',
    )
  })
  it("still splits real actions outside the quotes", async () => {
    assert.equal(
      args(await parse("moderation", 'ban bobby then send "Done, thanks" to #general')),
      'discord_ban_member{"user_id":"333333333333333331","delete_message_seconds":0} + discord_send_message{"channel_id":"111111111111111111","content":"Done, thanks"}',
    )
  })
})

describe("quote masking", () => {
  it("blanks quoted spans only when quotes are balanced", () => {
    assert.equal(maskQuotes('say "a, b" now'), 'say ______ now')
    assert.equal(maskQuotes('say "a, b now'), 'say "a, b now') // unbalanced: leave alone
    assert.equal(maskQuotes("don't kick, it's rude"), "don't kick, it's rude") // apostrophes are not quotes
  })
  it("sees conjunctions outside quotes and ignores those inside", () => {
    assert.equal(hasConjunction('send "this and that" to #general'), false)
    assert.equal(hasConjunction('send "hi" to #general and ban bobby'), true)
    assert.equal(splitClauses('send "a, b" to #rules, ban bobby').length, 2)
  })
})

describe("fast lane corpus: what must never run on a guess", () => {
  const mustDecline: [string, string][] = [
    ["moderation", "kick ali"], // only partial matches
    ["moderation", "ban everyone"],
    ["moderation", "kick nobody-here"],
    ["channel_management", "delete the channel"],
    ["channel_management", "delete the channel nonexistent"],
    ["channel_management", "create a channel for news"],
    ["channel_management", "create a text channel in the Games category"],
    ["channel_management", "create a voice channel called gaming lounge"],
    ["role_management", "create a role for helpers"],
    ["messaging", "send"],
    ["messaging", "send hello"], // no channel named
    ["messaging", "send hello to #nonexistent"],
  ]
  for (const [label, prompt] of mustDecline) {
    it(`declines "${prompt}"`, async () => {
      const plan = await parse(label, prompt)
      assert.equal(args(plan), null, args(plan) ?? "")
    })
  }
  it("matches a member only exactly, never by a partial name", async () => {
    assert.equal(args(await parse("moderation", "kick alice")), 'discord_kick_member{"user_id":"333333333333333332"}')
    assert.equal(args(await parse("moderation", "kick ali")), null)
  })
  it("builds the plans it is meant to", async () => {
    assert.equal(args(await parse("moderation", "unban spammer")), 'discord_unban_member{"user_id":"444444444444444441"}')
    assert.equal(args(await parse("channel_management", "delete the channel old-news")), 'discord_delete_channel{"channel_id":"111111111111111113"}')
    assert.equal(args(await parse("inspection", "list the channels")), "discord_list_channels{}")
  })
  it("never turns two actions into one", async () => {
    for (const prompt of ["ban bobby and kick alice2", "Ban bobby And kick alice2", "BAN bobby AND KICK alice2"]) {
      assert.equal((await parse("moderation", prompt))?.steps.length, 2, prompt)
    }
  })
})

describe("plan validation against the server", () => {
  it("accepts real channel and role references", () => {
    const steps = [call("discord_delete_channel", { channel_id: "111111111111111113" }), call("discord_delete_role", { role_id: "222222222222222221" })]
    assert.deepEqual(findUnknownReferences(steps, entities), [])
  })
  it("catches an ID the model invented", () => {
    const found = findUnknownReferences([call("discord_delete_channel", { channel_id: "999999999999999999" })], entities)
    assert.equal(found.length, 1)
    assert.equal(found[0].kind, "channel")
    assert.ok(unknownReferenceMessage(found).includes("999999999999999999"))
  })
  it("checks a role used as a permission target", () => {
    const steps = [call("discord_set_channel_permission", { channel_id: "111111111111111111", target_id: "888888888888888888", target_type: "role", allow: "1" })]
    assert.equal(findUnknownReferences(steps, entities)[0]?.kind, "role")
  })
  it("leaves member IDs to Discord, since only some members are known", () => {
    assert.deepEqual(findUnknownReferences([call("discord_kick_member", { user_id: "999999999999999999" })], entities), [])
  })
})

describe("name → ID resolution for on-device plans", () => {
  it("resolves channel, role and member names to real IDs", () => {
    const { steps: resolved, unresolved } = resolvePlanReferences(
      [
        call("discord_send_message", { channel_id: "#general", content: "hi" }),
        call("discord_add_member_role", { user_id: "@alice", role_id: "mods" }),
      ],
      entities,
    )
    assert.deepEqual(unresolved, [])
    assert.equal(resolved[0].arguments.channel_id, "111111111111111111")
    assert.equal(resolved[1].arguments.user_id, "333333333333333332")
    assert.equal(resolved[1].arguments.role_id, "222222222222222221")
  })
  it("keeps snowflakes and non-Discord steps untouched", () => {
    const { steps: resolved, unresolved } = resolvePlanReferences(
      [call("discord_read_messages", { channel_id: "111111111111111112" }), call("sandbox_exec", { command: "ls" })],
      entities,
    )
    assert.deepEqual(unresolved, [])
    assert.equal(resolved[0].arguments.channel_id, "111111111111111112")
    assert.equal(resolved[1].arguments.command, "ls")
  })
  it("reports names that match nothing instead of guessing", () => {
    const { unresolved } = resolvePlanReferences(
      [
        call("discord_send_message", { channel_id: "#nowhere", content: "x" }),
        call("discord_kick_member", { user_id: "mallory" }),
      ],
      entities,
    )
    assert.equal(unresolved.length, 2)
    const message = unresolvedReferenceMessage(unresolved)
    assert.ok(message.includes("#nowhere"))
    assert.ok(message.includes("mallory"))
  })
  it("finds a banned user through the bans list for unban", () => {
    const { steps: resolved, unresolved } = resolvePlanReferences(
      [call("discord_unban_member", { user_id: "spammer" })],
      entities,
    )
    assert.deepEqual(unresolved, [])
    assert.equal(resolved[0].arguments.user_id, "444444444444444441")
  })
  it("resolves a role used as a permission overwrite target", () => {
    const { steps: resolved, unresolved } = resolvePlanReferences(
      [call("discord_set_channel_permission", { channel_id: "general", target_id: "mods", target_type: "role", allow: "0", deny: "0" })],
      entities,
    )
    assert.deepEqual(unresolved, [])
    assert.equal(resolved[0].arguments.target_id, "222222222222222221")
  })
})

describe("readable approval cards", () => {
  it("shows names next to IDs when they are known", () => {
    const names = nameMap(entities)
    const text = describeCall(call("discord_kick_member", { user_id: "333333333333333331" }), names)
    assert.ok(text.includes("@bobby (333333333333333331)"), text)
    assert.ok(describeCall(call("discord_delete_channel", { channel_id: "111111111111111113" }), names).includes("#old-news (111111111111111113)"))
  })
  it("falls back to the bare ID when the name is unknown", () => {
    assert.equal(describeCall(call("discord_kick_member", { user_id: "555555555555555555" }), nameMap(entities)), "kick member (user: 555555555555555555)")
  })
})

describe("prompt coach", () => {
  const levels = (text: string) => analyzePrompt(text).notes.map((n) => `${n.level}:${n.text.slice(0, 24)}`)
  it("asks for a request when empty", () => {
    assert.equal(analyzePrompt("   ").notes[0].level, "warn")
  })
  it("warns about mass mentions", () => {
    assert.ok(analyzePrompt("send hello to #general and ping @everyone").notes.some((n) => n.level === "warn" && n.text.includes("@everyone")))
  })
  it("warns about bulk destructive requests and says approval will be needed", () => {
    const { notes, approvals } = analyzePrompt("delete all channels")
    assert.ok(notes.some((n) => n.level === "warn" && n.text.includes("Bulk")))
    assert.ok(approvals.includes("Deleting a channel"))
  })
  it("asks for a name and for the message in quotes", () => {
    assert.ok(analyzePrompt("make a channel for news").notes.some((n) => n.text.includes("called")))
    assert.ok(analyzePrompt("send hello world to #general").notes.some((n) => n.text.includes("quotes")))
  })
  it("flags pronouns with nothing to point at, but not when a target is named", () => {
    assert.ok(analyzePrompt("delete it").notes.some((n) => n.text.includes("point at")))
    assert.ok(!analyzePrompt("delete it from #general").notes.some((n) => n.text.includes("point at")))
  })
  it("does not count quoted commas as extra actions", () => {
    assert.ok(!levels('send "Welcome, everyone, to the server" to #general').some((l) => l.includes("actions detected")))
  })
  it("names the steps an instant-lane request would run, without running anything", async () => {
    const result = await coachPrompt("delete the channel old-news", entities)
    assert.ok(result.instantPlan?.[0].includes("#old-news (111111111111111113)") || result.instantPlan?.[0].includes("111111111111111113"), String(result.instantPlan))
    assert.ok(result.approvals.includes("Deleting a channel"))
  })
  it("does not name a guess as how it read the request", async () => {
    const result = await coachPrompt("hmm maybe do the thing", entities)
    assert.equal(result.reading?.label, "unclear")
  })
  it("has example prompts that the coach itself finds no warnings in", () => {
    for (const group of EXAMPLE_PROMPTS) {
      for (const prompt of group.prompts) {
        assert.ok(!analyzePrompt(prompt).notes.some((n) => n.level === "warn"), prompt)
      }
    }
  })
})
