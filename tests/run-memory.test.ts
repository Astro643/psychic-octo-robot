import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import { deriveTodos, extractFacts, mergeScratchpad } from "../app/lib/run-memory.ts"

describe("deriveTodos", () => {
  it("derives done/remaining/blocked purely from run state", () => {
    const todos = deriveTodos(
      [
        { label: "List channels", ok: true },
        { label: "Read #general", ok: false },
      ],
      [{ label: "Create #announcements" }, { label: "Post welcome" }],
    )
    assert.deepEqual(todos.done, ["List channels"])
    assert.deepEqual(todos.blocked, ["Read #general"])
    assert.deepEqual(todos.remaining, ["Create #announcements", "Post welcome"])
  })

  it("returns empty lists for a fresh run", () => {
    assert.deepEqual(deriveTodos([], []), { done: [], remaining: [], blocked: [] })
  })
})

describe("extractFacts", () => {
  it("pulls channel ids out of discord_list_channels output", () => {
    const output = JSON.stringify([{ id: "123456789012345678", name: "general" }, { id: "bad", name: "x" }])
    const facts = extractFacts("discord_list_channels", true, output)
    assert.deepEqual(facts, ['channel "#general" = 123456789012345678'])
  })

  it("handles output with a trailing [verify] note", () => {
    const output = JSON.stringify({ id: "123456789012345678", name: "My Server" }) + "\n[verify] checked"
    const facts = extractFacts("discord_get_guild", true, output)
    assert.deepEqual(facts, ['server "My Server" = 123456789012345678'])
  })

  it("returns nothing for failed calls, non-discord tools, and unparseable output", () => {
    assert.deepEqual(extractFacts("discord_list_channels", false, "[]"), [])
    assert.deepEqual(extractFacts("sandbox_web_search", true, "[]"), [])
    assert.deepEqual(extractFacts("discord_list_channels", true, "not json"), [])
  })
})

describe("mergeScratchpad", () => {
  it("appends new facts and dedupes identical ones", () => {
    const first = mergeScratchpad("", ['channel "#general" = 111111111111111111'])
    const second = mergeScratchpad(first, ['channel "#general" = 111111111111111111', 'role "admin" = 222222222222222222'])
    assert.equal(second.split("\n").length, 2)
    assert.ok(second.includes('role "admin" = 222222222222222222'))
  })

  it("caps the scratchpad by dropping the oldest lines", () => {
    let pad = ""
    for (let i = 0; i < 60; i++) pad = mergeScratchpad(pad, [`fact ${i} ` + "x".repeat(100)])
    assert.ok(pad.length <= 2000)
    assert.ok(!pad.includes("fact 0 "))
  })
})
