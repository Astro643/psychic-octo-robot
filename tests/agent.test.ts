import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import { parseAgentPlanInput, parseAgentTurn, type AgentTodos } from "../app/lib/agent.ts"

const TOOL_CALL = { tool: "discord_list_channels", label: "List channels", arguments: {} }

describe("parseAgentTurn memory fields", () => {
  it("reads todos and scratchpad off a tool turn", () => {
    const turn = parseAgentTurn({
      type: "tool",
      call: TOOL_CALL,
      todos: { done: ["read channels"], remaining: ["create #news"], blocked: [] },
      scratchpad: "general = 111",
    })
    assert.equal(turn?.type, "tool")
    assert.deepEqual(turn?.todos, { done: ["read channels"], remaining: ["create #news"], blocked: [] })
    assert.equal(turn?.scratchpad, "general = 111")
  })

  it("reads memory off a final turn too", () => {
    const turn = parseAgentTurn({
      type: "final",
      answer: "done",
      todos: { done: ["everything"], remaining: [], blocked: [] },
      scratchpad: "",
    })
    assert.equal(turn?.type, "final")
    assert.deepEqual(turn?.todos?.done, ["everything"])
    assert.equal(turn?.scratchpad, "")
  })

  it("leaves memory undefined when the model does not send it", () => {
    const turn = parseAgentTurn({ type: "tool", call: TOOL_CALL })
    assert.equal(turn?.type, "tool")
    assert.equal(turn?.todos, undefined)
    assert.equal(turn?.scratchpad, undefined)
  })

  it("drops malformed todos but keeps a valid scratchpad", () => {
    const turn = parseAgentTurn({
      type: "tool",
      call: TOOL_CALL,
      todos: "not a list",
      scratchpad: 42,
    })
    assert.equal(turn?.todos, undefined)
    assert.equal(turn?.scratchpad, undefined)
  })

  it("sanitizes todo lists: strings only, capped length and count", () => {
    const many = Array.from({ length: 30 }, (_, i) => `item ${i}`)
    const turn = parseAgentTurn({
      type: "tool",
      call: TOOL_CALL,
      todos: { done: ["ok", 7, "  ", null], remaining: many, blocked: ["x".repeat(500)] },
    })
    const todos = turn?.todos as AgentTodos
    assert.deepEqual(todos.done, ["ok"])
    assert.equal(todos.remaining.length, 20)
    assert.equal(todos.blocked[0].length, 200)
  })

  it("caps the scratchpad length", () => {
    const turn = parseAgentTurn({
      type: "final",
      answer: "done",
      scratchpad: "y".repeat(5000),
    })
    assert.equal(turn?.scratchpad?.length, 2000)
  })

  it("parses a parallel tools batch with memory fields", () => {
    const turn = parseAgentTurn({
      type: "tools",
      calls: [TOOL_CALL, { tool: "discord_list_roles", label: "Roles", arguments: {} }],
      todos: { done: [], remaining: ["inspect"], blocked: [] },
      scratchpad: "ids noted",
    })
    assert.equal(turn?.type, "tools")
    if (turn?.type === "tools") assert.equal(turn.calls.length, 2)
    assert.deepEqual(turn?.todos?.remaining, ["inspect"])
    assert.equal(turn?.scratchpad, "ids noted")
  })

  it("rejects batches that are empty, oversized, or contain an invalid call", () => {
    assert.equal(parseAgentTurn({ type: "tools", calls: [] }), null)
    assert.equal(
      parseAgentTurn({ type: "tools", calls: Array.from({ length: 5 }, () => TOOL_CALL) }),
      null,
    )
    assert.equal(parseAgentTurn({ type: "tools", calls: [TOOL_CALL, { tool: "not_a_tool" }] }), null)
    assert.equal(parseAgentTurn({ type: "tools" }), null)
  })

  it("still rejects turns without a valid call or answer", () => {
    assert.equal(parseAgentTurn({ type: "tool", todos: { done: ["x"], remaining: [], blocked: [] } }), null)
    assert.equal(parseAgentTurn({ type: "final", todos: { done: ["x"], remaining: [], blocked: [] } }), null)
    assert.equal(parseAgentTurn(null), null)
  })
})

describe("parseAgentPlanInput memory fields", () => {
  const PLAN = {
    type: "plan",
    prompt: "post a welcome",
    summary: "Post a welcome",
    steps: [{ tool: "discord_send_message", label: "Say hi", arguments: { channel_id: "general", content: "hi" } }],
  }

  it("accepts a self-contained plan with answer, todos and scratchpad", () => {
    const plan = parseAgentPlanInput({
      ...PLAN,
      answer: "posted the welcome in #general",
      todos: { done: [], remaining: ["post welcome"], blocked: [] },
      scratchpad: "general = #general",
    })
    assert.equal(plan?.answer, "posted the welcome in #general")
    assert.deepEqual(plan?.todos, { done: [], remaining: ["post welcome"], blocked: [] })
    assert.equal(plan?.scratchpad, "general = #general")
  })

  it("leaves the memory fields undefined when absent or malformed", () => {
    const plan = parseAgentPlanInput({ ...PLAN, todos: "junk", scratchpad: 7, answer: "   " })
    assert.equal(plan?.todos, undefined)
    assert.equal(plan?.scratchpad, undefined)
    assert.equal(plan?.answer, undefined)
  })

  it("still requires a prompt and valid steps", () => {
    assert.equal(parseAgentPlanInput({ ...PLAN, prompt: "" }), null)
    assert.equal(parseAgentPlanInput({ ...PLAN, steps: [] }), null)
    assert.equal(parseAgentPlanInput({ ...PLAN, steps: [{ tool: "bogus", label: "x", arguments: {} }] }), null)
  })
})
