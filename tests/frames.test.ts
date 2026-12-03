import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import { STATUS_LABELS, toRunSummary } from "../app/lib/frames.ts"
import type { RunRow } from "../app/lib/db.ts"

const run = (over: Partial<RunRow> = {}): RunRow => ({
  id: "r1",
  user_id: "u1",
  kind: "agent",
  prompt: "Tidy the channels",
  plan: null,
  state: null,
  status: "completed",
  result: null,
  approval: null,
  created_at: new Date("2026-11-28T10:00:00.000Z"),
  updated_at: new Date("2026-11-28T10:05:00.000Z"),
  ...over,
})

describe("toRunSummary", () => {
  it("keeps the prompt, status and update time", () => {
    assert.deepEqual(toRunSummary(run()), {
      id: "r1",
      prompt: "Tidy the channels",
      status: "completed",
      updated: "2026-11-28T10:05:00.000Z",
    })
  })

  it("collapses whitespace and trims long prompts to one line", () => {
    const summary = toRunSummary(run({ prompt: "  a\n\n  b   " + "x".repeat(300) }))
    assert.ok(!/\s{2,}|\n/.test(summary.prompt))
    assert.equal(summary.prompt.length, 120)
    assert.ok(summary.prompt.endsWith("…"))
  })

  it("falls back to the creation time, then to nothing", () => {
    assert.equal(toRunSummary(run({ updated_at: undefined })).updated, "2026-11-28T10:00:00.000Z")
    assert.equal(toRunSummary(run({ updated_at: undefined, created_at: undefined })).updated, "")
  })
})

describe("STATUS_LABELS", () => {
  it("names every status a run can have", () => {
    for (const status of ["processing", "awaiting_approval", "completed", "failed", "cancelled"]) {
      assert.ok(STATUS_LABELS[status], status)
    }
  })
})
