import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import { fastLanePlan, type GuildEntities } from "../app/lib/fastlane.ts"

const entities: GuildEntities = {
  channels: [
    { id: "111111111111111111", name: "general", type: 0 },
    { id: "222222222222222222", name: "memes", type: 0 },
  ],
  roles: [{ id: "333333333333333333", name: "vip", type: 0 } as never],
  members: [{ id: "444444444444444444", name: "trollface" }],
  bans: [],
}

describe("fastLanePlan discord_other fallback", () => {
  it("parses a send-message prompt the classifier labeled discord_other", async () => {
    const plan = await fastLanePlan(
      'Send a message to #general that says "hello from the agent"',
      "discord_other",
      0.53,
      entities,
    )
    assert.ok(plan)
    assert.equal(plan.steps.length, 1)
    assert.equal(plan.steps[0].tool, "discord_send_message")
    assert.equal(plan.steps[0].arguments.channel_id, "111111111111111111")
    assert.equal(plan.steps[0].arguments.content, "hello from the agent")
  })

  it("parses create-role without needing guild entities", async () => {
    const plan = await fastLanePlan("create a new role called as admin", "discord_other", 0.5, null)
    assert.ok(plan)
    assert.equal(plan.steps[0].tool, "discord_create_role")
    assert.equal(plan.steps[0].arguments.name, "admin")
  })

  it("returns null for vague discord_other prompts", async () => {
    const plan = await fastLanePlan("my server is dying help", "discord_other", 0.4, entities)
    assert.equal(plan, null)
  })

  it("still refuses partial multi-step plans", async () => {
    const plan = await fastLanePlan(
      "send hi to #general and what is the weather tomorrow",
      "discord_other",
      0.5,
      entities,
    )
    assert.equal(plan, null)
  })

  it("parses a clean multi-step discord prompt", async () => {
    const plan = await fastLanePlan(
      "send hi to #general and create a role called vip",
      "discord_other",
      0.5,
      entities,
    )
    assert.ok(plan)
    assert.equal(plan.steps.length, 2)
    assert.equal(plan.steps[0].tool, "discord_send_message")
    assert.equal(plan.steps[1].tool, "discord_create_role")
  })
})
