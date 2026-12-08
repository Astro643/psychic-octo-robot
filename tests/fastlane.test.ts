import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import { fastLanePlan, webSearchMultiPlan, webSearchPlan, type GuildEntities } from "../app/lib/fastlane.ts"
import type { IntentResult } from "../app/lib/intent.ts"

const entities: GuildEntities = {
  channels: [
    { id: "111111111111111111", name: "general", type: 0 },
    { id: "222222222222222222", name: "memes", type: 0 },
  ],
  roles: [
    { id: "333333333333333333", name: "vip", type: 0 } as never,
    { id: "555555555555555555", name: "admin", type: 0 } as never,
  ],
  members: [
    { id: "444444444444444444", name: "trollface" },
    { id: "666666666666666666", name: "spammer" },
  ],
  bans: [{ id: "777777777777777777", name: "bannedguy" }],
}

// Minimal IntentResult for tests: label + confidence, with optional
// per-class probabilities for the grammar vote.
function intent(label: string, confidence: number, probabilities: Record<string, number> = {}): IntentResult {
  return { label, confidence, probabilities: { [label]: confidence, ...probabilities } }
}

describe("fastLanePlan discord_other fallback", () => {
  it("parses a send-message prompt the classifier labeled discord_other", async () => {
    const plan = await fastLanePlan(
      'Send a message to #general that says "hello from the agent"',
      intent("discord_other", 0.53, { messaging: 0.4 }),
      entities,
    )
    assert.ok(plan)
    assert.equal(plan.steps.length, 1)
    assert.equal(plan.steps[0].tool, "discord_send_message")
    assert.equal(plan.steps[0].arguments.channel_id, "111111111111111111")
    assert.equal(plan.steps[0].arguments.content, "hello from the agent")
    assert.equal(plan.answer, "Sent a message to #general")
  })

  it("parses create-role without needing guild entities", async () => {
    const plan = await fastLanePlan("create a new role called as admin", intent("discord_other", 0.5), null)
    assert.ok(plan)
    assert.equal(plan.steps[0].tool, "discord_create_role")
    assert.equal(plan.steps[0].arguments.name, "admin")
  })

  it("returns null for vague discord_other prompts", async () => {
    const plan = await fastLanePlan("my server is dying help", intent("discord_other", 0.4), entities)
    assert.equal(plan, null)
  })

  it("still refuses partial multi-step plans", async () => {
    const plan = await fastLanePlan(
      "send hi to #general and what is the weather tomorrow",
      intent("discord_other", 0.5),
      entities,
    )
    assert.equal(plan, null)
  })

  it("parses a clean multi-step discord prompt", async () => {
    const plan = await fastLanePlan(
      "send hi to #general and create a role called vip",
      intent("discord_other", 0.5),
      entities,
    )
    assert.ok(plan)
    assert.equal(plan.steps.length, 2)
    assert.equal(plan.steps[0].tool, "discord_send_message")
    assert.equal(plan.steps[1].tool, "discord_create_role")
    assert.equal(plan.answer, "Sent a message to #general; Created the role vip")
  })
})

describe("fastLanePlan grammar vote", () => {
  it("parses a prompt the classifier confidently mislabeled", async () => {
    // "chat" at 0.9 would previously never reach the grammars.
    const plan = await fastLanePlan(
      "post hello world to #general",
      intent("chat", 0.9, { messaging: 0.5, discord_other: 0.3 }),
      entities,
    )
    assert.ok(plan)
    assert.equal(plan.steps[0].tool, "discord_send_message")
    assert.equal(plan.route, undefined) // route is stamped by generateAgentPlan
  })

  it("returns null when no grammar matches even with discord probabilities", async () => {
    const plan = await fastLanePlan(
      "what is the airspeed velocity of an unladen swallow",
      intent("other", 0.7, { messaging: 0.1, channel_management: 0.08 }),
      entities,
    )
    assert.equal(plan, null)
  })

  it("tries grammars in probability order", async () => {
    // Both role_management and channel_management have nonzero probability;
    // the text only parses as a channel create, so order must not matter for
    // correctness — but the channel grammar must get its shot.
    const plan = await fastLanePlan(
      "create a channel called announcements",
      intent("role_management", 0.6, { channel_management: 0.55, role_management: 0.6 }),
      entities,
    )
    assert.ok(plan)
    assert.equal(plan.steps[0].tool, "discord_create_channel")
    assert.equal(plan.steps[0].arguments.name, "announcements")
  })
})

describe("webSearchPlan", () => {
  it("builds a search plan without needing Discord entities", () => {
    const plan = webSearchPlan(
      "search the web for the weather in paris",
      intent("web_search", 0.9),
    )
    assert.ok(plan)
    assert.equal(plan.steps[0].tool, "sandbox_web_search")
    assert.equal(plan.steps[0].arguments.query, "the weather in paris")
    assert.equal(plan.answer, undefined) // results still need a summarizing turn
  })

  it("keeps the query's original capitalization", () => {
    const plan = webSearchPlan("google React Server Components docs", intent("web_search", 0.9))
    assert.equal(plan?.steps[0].arguments.query, "React Server Components docs")
  })

  it("declines low-confidence, conjunction, and empty queries", () => {
    assert.equal(webSearchPlan("search the web for cats", intent("web_search", 0.5)), null)
    assert.equal(webSearchPlan("search the web for cats and post to #general", intent("web_search", 0.9)), null)
    assert.equal(webSearchPlan("search the web", intent("web_search", 0.9)), null)
    assert.equal(webSearchPlan("search the web for cats", intent("chat", 0.9)), null)
  })
})

describe("webSearchMultiPlan", () => {
  it("builds one search step per numbered topic and strips the instruction tail", () => {
    const plan = webSearchMultiPlan(
      "Search for: (1) current React version release notes, (2) Node.js LTS schedule, (3) Tailwind CSS v4 changes, (4) Postgres 17 new features. Summarize each in two sentences.",
      intent("web_search", 0.52),
    )
    assert.ok(plan)
    assert.equal(plan.steps.length, 4)
    assert.deepEqual(
      plan.steps.map((s) => s.arguments.query),
      [
        "current React version release notes",
        "Node.js LTS schedule",
        "Tailwind CSS v4 changes",
        "Postgres 17 new features",
      ],
    )
    assert.ok(plan.steps.every((s) => s.tool === "sandbox_web_search"))
    assert.equal(plan.answer, undefined) // synthesis still needs a turn
  })

  it("handles comma lists at full confidence", () => {
    const plan = webSearchMultiPlan(
      "search the web for react release notes, node lts schedule, and tailwind v4 changes",
      intent("web_search", 0.9),
    )
    assert.ok(plan)
    assert.equal(plan.steps.length, 3)
  })

  it("declines mixed jobs, low confidence, and non-search labels", () => {
    // An action clause inside the list means it's not a pure research request.
    assert.equal(
      webSearchMultiPlan("search for cats, dogs, and post the results to #general", intent("web_search", 0.9)),
      null,
    )
    // Comma lists keep the 0.8 bar; numbered lists accept 0.45+.
    assert.equal(webSearchMultiPlan("search for cats, dogs", intent("web_search", 0.5)), null)
    assert.equal(webSearchMultiPlan("(1) feed the cat (2) walk the dog", intent("web_search", 0.9)), null)
    assert.equal(
      webSearchMultiPlan("Search for: (1) cats (2) dogs", intent("chat", 0.9)),
      null,
    )
  })

  it("requires at least two topics", () => {
    assert.equal(webSearchMultiPlan("Search for: (1) only one topic here", intent("web_search", 0.9)), null)
  })
})

describe("fastLanePlan role removal and ban reasons", () => {
  it("removes a role with 'remove the X role from @user'", async () => {
    const plan = await fastLanePlan(
      "remove the vip role from @trollface",
      intent("role_management", 0.95),
      entities,
    )
    assert.ok(plan)
    assert.equal(plan.steps[0].tool, "discord_remove_member_role")
    assert.equal(plan.steps[0].arguments.user_id, "444444444444444444")
    assert.equal(plan.steps[0].arguments.role_id, "333333333333333333")
  })

  it("removes a role with 'remove @user's X role'", async () => {
    const plan = await fastLanePlan(
      "remove trollface's admin role",
      intent("role_management", 0.9, { role_management: 0.9 }),
      entities,
    )
    assert.ok(plan)
    assert.equal(plan.steps[0].tool, "discord_remove_member_role")
    assert.equal(plan.steps[0].arguments.role_id, "555555555555555555")
  })

  it("captures a ban reason", async () => {
    const plan = await fastLanePlan(
      "ban @spammer for spamming the chat",
      intent("moderation", 0.95),
      entities,
    )
    assert.ok(plan)
    assert.equal(plan.steps[0].tool, "discord_ban_member")
    assert.equal(plan.steps[0].arguments.user_id, "666666666666666666")
    assert.equal(plan.steps[0].arguments.reason, "spamming the chat")
  })

  it("refuses a ban with an unrecognized tail", async () => {
    const plan = await fastLanePlan(
      "ban @spammer forever and ever",
      intent("moderation", 0.95),
      entities,
    )
    // "forever and ever" has a conjunction → multi-step path → second clause
    // "ever" can't parse → null. Either way, no partial plan.
    assert.equal(plan, null)
  })
})
