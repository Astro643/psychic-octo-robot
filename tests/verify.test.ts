import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import { parseCriticVerdict } from "../app/lib/verify.ts"

describe("parseCriticVerdict", () => {
  it("accepts a pass verdict", () => {
    const v = parseCriticVerdict({ verdict: "pass", missing: [], answer: "all done" })
    assert.equal(v?.verdict, "pass")
    assert.deepEqual(v?.missing, [])
    assert.equal(v?.answer, "all done")
  })

  it("accepts a gap verdict with missing items", () => {
    const v = parseCriticVerdict({ verdict: "gap", missing: ["channel #news was never created"], answer: "partial" })
    assert.equal(v?.verdict, "gap")
    assert.deepEqual(v?.missing, ["channel #news was never created"])
  })

  it("rejects unknown verdicts and non-objects", () => {
    assert.equal(parseCriticVerdict({ verdict: "maybe" }), null)
    assert.equal(parseCriticVerdict(null), null)
    assert.equal(parseCriticVerdict("pass"), null)
  })

  it("sanitizes missing items and answer length", () => {
    const v = parseCriticVerdict({
      verdict: "gap",
      missing: ["ok", 5, "  ", "x".repeat(500)],
      answer: "a".repeat(9000),
    })
    assert.deepEqual(v?.missing, ["ok", "x".repeat(200)])
    assert.equal(v?.answer?.length, 4000)
  })

  it("treats absent answer as undefined so the draft is kept", () => {
    const v = parseCriticVerdict({ verdict: "pass", missing: [] })
    assert.equal(v?.answer, undefined)
  })
})
