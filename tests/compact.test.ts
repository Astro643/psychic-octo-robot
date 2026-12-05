import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import { compactMessages, messagesChars } from "../app/lib/compact.ts"
import type { AgentMessage } from "../app/lib/agent.ts"

const msg = (role: AgentMessage["role"], content: string): AgentMessage => ({ role, content })

describe("compactMessages", () => {
  it("returns the same list when under the threshold", () => {
    const messages = [msg("user", "hi"), msg("tool", "x".repeat(1000))]
    assert.equal(compactMessages(messages), messages)
  })

  it("clips old tool outputs but keeps the recent ones verbatim", () => {
    const messages: AgentMessage[] = [
      msg("user", "do the thing"),
      msg("assistant", JSON.stringify({ type: "tool", call: { tool: "t", label: "l", arguments: {} } })),
      msg("tool", "OLD" + "x".repeat(5000)),
      msg("assistant", JSON.stringify({ type: "tool", call: { tool: "t2", label: "l2", arguments: {} } })),
      msg("tool", "RECENT" + "y".repeat(5000)),
    ]
    const out = compactMessages(messages, { threshold: 100, keepRecent: 2, clip: 50 })
    assert.ok(out[2].content.startsWith("OLD"))
    assert.ok(out[2].content.includes("compacted"))
    assert.ok(out[2].content.length < 200)
    assert.equal(out[4].content, messages[4].content) // recent tool output untouched
    assert.equal(out[0], messages[0]) // user message untouched
  })

  it("never clips user messages even when they are old", () => {
    const messages: AgentMessage[] = [msg("user", "U".repeat(5000)), msg("tool", "t".repeat(5000))]
    const out = compactMessages(messages, { threshold: 10, keepRecent: 0, clip: 50 })
    assert.equal(out[0].content, messages[0].content)
  })

  it("is idempotent: compacting twice changes nothing further", () => {
    const messages: AgentMessage[] = [msg("tool", "z".repeat(9000))]
    const once = compactMessages(messages, { threshold: 10, keepRecent: 0, clip: 50 })
    const twice = compactMessages(once, { threshold: 10, keepRecent: 0, clip: 50 })
    assert.equal(twice, once)
  })

  it("counts characters across all messages", () => {
    assert.equal(messagesChars([msg("user", "abc"), msg("tool", "de")]), 5)
  })
})
