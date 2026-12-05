import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import { acceptableLocalReply } from "../app/ui/local-chat.ts"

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
