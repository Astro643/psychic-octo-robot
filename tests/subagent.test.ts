import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import {
  isSubagentTool,
  SUBAGENT_DAILY_LIMIT,
  SUBAGENT_MAX_CALLS,
  SUBAGENT_MAX_PER_RUN,
  SUBAGENT_MAX_TURNS,
  SUBAGENT_MIN_STEPS,
  subagentBrief,
  subagentDailyKey,
  subagentLabel,
} from "../app/lib/subagent.ts"
import type { AgentToolCall } from "../app/lib/agent-tools.ts"

const call = (tool: string, label = tool): AgentToolCall => ({
  tool: tool as AgentToolCall["tool"],
  label,
  arguments: {},
})

describe("subagent gating constants", () => {
  it("defaults to a restricted Trial version: small caps, read-only toolset", () => {
    assert.equal(SUBAGENT_MIN_STEPS, 3)
    assert.ok(SUBAGENT_MAX_PER_RUN <= 5)
    assert.ok(SUBAGENT_MAX_TURNS <= 10)
    assert.ok(SUBAGENT_DAILY_LIMIT > 0)
    assert.ok(SUBAGENT_MAX_CALLS >= SUBAGENT_MIN_STEPS)
  })

  it("only ever delegates read-only research tools", () => {
    for (const tool of [
      "discord_get_guild",
      "discord_list_channels",
      "discord_list_roles",
      "discord_list_members",
      "discord_read_messages",
      "sandbox_web_search",
    ]) {
      assert.ok(isSubagentTool(tool), tool)
    }
    for (const tool of [
      "discord_send_message",
      "discord_delete_channel",
      "discord_ban_member",
      "sandbox_exec",
      "sandbox_browse",
      "http_request",
      "agent_subagent",
    ]) {
      assert.ok(!isSubagentTool(tool), tool)
    }
  })
})

describe("subagentBrief", () => {
  it("includes the goal, the exact assigned calls, and the read-only rule", () => {
    const brief = subagentBrief("compare pricing on 3 sites", [
      { tool: "sandbox_web_search", label: "Search A", arguments: { query: "site a pricing" } },
      { tool: "sandbox_web_search", label: "Search B", arguments: { query: "site b pricing" } },
      { tool: "sandbox_web_search", label: "Search C", arguments: { query: "site c pricing" } },
    ])
    assert.ok(brief.includes("compare pricing on 3 sites"))
    assert.ok(brief.includes('"query":"site a pricing"'))
    assert.ok(brief.includes("read-only"))
    assert.ok(brief.includes("type"))
  })
})

describe("subagentLabel / subagentDailyKey", () => {
  it("summarizes the cluster's tools and count", () => {
    const label = subagentLabel([call("sandbox_web_search"), call("sandbox_web_search"), call("discord_read_messages")])
    assert.ok(label.includes("3 lookups"))
    assert.ok(label.includes("web search"))
  })

  it("builds a per-user per-day key", () => {
    const key = subagentDailyKey("user-1", new Date("2025-06-15T12:00:00Z"))
    assert.equal(key, "subagents:user-1:2025-06-15")
  })
})
