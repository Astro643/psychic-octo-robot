import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import { acceptableLocalReply, parseLocalPlan } from "../app/ui/local-chat.ts"

describe("acceptableLocalReply", () => {
  it("accepts normal short chat replies", () => {
    assert.equal(acceptableLocalReply("lol fair enough"), true)
    assert.equal(acceptableLocalReply("honestly? i think the free plan covers most people"), true)
    assert.equal(acceptableLocalReply("you can link your server from the Task tab"), true)
  })

  it("rejects empty, overlong, and code-shaped output", () => {
    assert.equal(acceptableLocalReply(""), false)
    assert.equal(acceptableLocalReply("   "), false)
    assert.equal(acceptableLocalReply("x".repeat(601)), false)
    assert.equal(acceptableLocalReply('```json\n{"type":"tool"}\n```'), false)
    assert.equal(acceptableLocalReply('{"type":"final","answer":"hi"}'), false)
  })

  it("rejects promises to perform actions the chat tier cannot do", () => {
    assert.equal(acceptableLocalReply("i'll ban that member for you now"), false)
    assert.equal(acceptableLocalReply("on it — deleting the channel"), false)
    assert.equal(acceptableLocalReply("let me create that role real quick"), false)
    // Saying it *can't* do it is fine — that is exactly what the prompt asks for.
    assert.equal(acceptableLocalReply("i can't do that in chat — use the Task tab and i'll plan it out"), true)
  })

  it("rejects repetition loops", () => {
    const loop = Array.from({ length: 8 }, () => "the quick brown fox jumps").join(" ")
    assert.equal(acceptableLocalReply(loop), false)
  })
})

describe("parseLocalPlan", () => {
  it("parses a plan with valid steps", () => {
    const plan = parseLocalPlan(
      '{"type":"plan","summary":"Post a welcome","steps":[{"tool":"discord_send_message","label":"Say hi","arguments":{"channel_id":"#general","content":"hi"}}]}',
    )
    assert.equal(plan?.type, "plan")
    if (plan?.type === "plan") {
      assert.equal(plan.summary, "Post a welcome")
      assert.equal(plan.steps.length, 1)
      assert.equal(plan.steps[0].tool, "discord_send_message")
      assert.equal(plan.steps[0].arguments.channel_id, "#general")
    }
  })

  it("parses a chat answer", () => {
    assert.deepEqual(parseLocalPlan('{"type":"answer","answer":"hey! what can i do?"}'), {
      type: "answer",
      answer: "hey! what can i do?",
    })
  })

  it("extracts the JSON object from fences and stray prose", () => {
    const plan = parseLocalPlan('Here is the plan:\n```json\n{"type":"answer","answer":"ok"}\n```\nDone.')
    assert.equal(plan?.type, "answer")
  })

  it("rejects unknown tools, empty steps and non-object steps", () => {
    assert.equal(parseLocalPlan("not json at all"), null)
    assert.equal(parseLocalPlan("{}"), null)
    assert.equal(parseLocalPlan('{"type":"plan","summary":"x","steps":[]}'), null)
    assert.equal(
      parseLocalPlan('{"type":"plan","summary":"x","steps":[{"tool":"rm_rf","label":"x","arguments":{}}]}'),
      null,
    )
    assert.equal(parseLocalPlan('{"type":"plan","summary":"x","steps":["discord_send_message"]}'), null)
  })

  it("fixes trivial sloppiness instead of rejecting the plan", () => {
    const plan = parseLocalPlan(
      '{"type":"plan","summary":"x","steps":[{"tool":"discord_send_message"},{"tool":"discord_list_channels","label":"","arguments":"junk"}]}',
    )
    assert.equal(plan?.type, "plan")
    if (plan?.type === "plan") {
      assert.equal(plan.steps[0].label, "send message")
      assert.deepEqual(plan.steps[0].arguments, {})
      assert.equal(plan.steps[1].label, "list channels")
      assert.deepEqual(plan.steps[1].arguments, {})
    }
  })

  it("carries answer, todos and scratchpad on a self-contained plan", () => {
    const plan = parseLocalPlan(
      '{"type":"plan","summary":"Ban the spammer","answer":"banned @spammer","todos":{"done":[],"remaining":["ban"],"blocked":[]},"scratchpad":"spammer = @spammer","steps":[{"tool":"discord_ban_member","label":"Ban","arguments":{"user_id":"@spammer"}}]}',
    )
    assert.equal(plan?.type, "plan")
    if (plan?.type === "plan") {
      assert.equal(plan.answer, "banned @spammer")
      assert.deepEqual(plan.todos, { done: [], remaining: ["ban"], blocked: [] })
      assert.equal(plan.scratchpad, "spammer = @spammer")
    }
  })

  it("drops malformed memory fields but keeps the plan", () => {
    const plan = parseLocalPlan(
      '{"type":"plan","summary":"x","answer":"' + "y".repeat(2000) + '","todos":"junk","scratchpad":42,"steps":[{"tool":"discord_list_channels","label":"List","arguments":{}}]}',
    )
    assert.equal(plan?.type, "plan")
    if (plan?.type === "plan") {
      assert.equal(plan.answer, undefined)
      assert.equal(plan.todos, undefined)
      assert.equal(plan.scratchpad, undefined)
      assert.equal(plan.steps.length, 1)
    }
  })
})
