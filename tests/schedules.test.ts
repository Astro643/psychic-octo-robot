import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import { describeSchedule, nextRunAt, parseSchedule } from "../app/lib/schedules.ts"

describe("parseSchedule", () => {
  it("parses a daily schedule with a clock time", () => {
    const r = parseSchedule("every day at 9am post the morning standup")
    assert.equal(r?.spec.kind, "daily")
    assert.equal(r?.spec.runAt, "09:00")
    assert.equal(r?.prompt, "post the morning standup")
  })

  it("parses daily with 24h time and strips the clause from the end", () => {
    const r = parseSchedule("check the logs every day at 17:30")
    assert.equal(r?.spec.runAt, "17:30")
    assert.equal(r?.prompt, "check the logs")
  })

  it("parses weekly on a named day", () => {
    const r = parseSchedule("every friday at 5pm send the weekly recap")
    assert.equal(r?.spec.kind, "weekly")
    assert.equal(r?.spec.weekday, 5)
    assert.equal(r?.spec.runAt, "17:00")
    assert.equal(r?.prompt, "send the weekly recap")
  })

  it("defaults the time when only a cadence is given", () => {
    const r = parseSchedule("daily: water the plants")
    assert.equal(r?.spec.runAt, "09:00")
    assert.equal(r?.prompt, "water the plants")
  })

  it("uses the daypart default for morning/evening", () => {
    assert.equal(parseSchedule("every evening post the digest")?.spec.runAt, "18:00")
    assert.equal(parseSchedule("every morning check backups")?.spec.runAt, "09:00")
  })

  it("returns null for ordinary tasks and questions", () => {
    assert.equal(parseSchedule("list the channels in my server"), null)
    assert.equal(parseSchedule("should I post this every day?"), null)
    assert.equal(parseSchedule("every day"), null)
    assert.equal(parseSchedule("create a channel called everyday"), null)
  })
})

describe("nextRunAt", () => {
  const spec = { kind: "daily" as const, runAt: "09:00" }

  it("fires later the same day when the time is still ahead", () => {
    // 2026-01-10 08:00 UTC
    const from = new Date("2026-01-10T08:00:00Z")
    const next = nextRunAt(spec, "UTC", from)
    assert.equal(next.toISOString(), "2026-01-10T09:00:00.000Z")
  })

  it("rolls to tomorrow once the time has passed", () => {
    const from = new Date("2026-01-10T10:00:00Z")
    const next = nextRunAt(spec, "UTC", from)
    assert.equal(next.toISOString(), "2026-01-11T09:00:00.000Z")
  })

  it("respects the schedule's timezone", () => {
    // 13:30 UTC = 08:30 in New York (EST, UTC-5): 09:00 NY is still ahead.
    const from = new Date("2026-01-10T13:30:00Z")
    const next = nextRunAt(spec, "America/New_York", from)
    assert.equal(next.toISOString(), "2026-01-10T14:00:00.000Z")
  })

  it("weekly lands on the named weekday", () => {
    // 2026-01-07 is a Wednesday.
    const from = new Date("2026-01-07T12:00:00Z")
    const next = nextRunAt({ kind: "weekly", runAt: "09:00", weekday: 5 }, "UTC", from)
    assert.equal(next.toISOString(), "2026-01-09T09:00:00.000Z") // Friday
  })

  it("weekly skips today when the time already passed", () => {
    // Friday 2026-01-09 10:00 UTC, schedule Friday 09:00 → next Friday.
    const from = new Date("2026-01-09T10:00:00Z")
    const next = nextRunAt({ kind: "weekly", runAt: "09:00", weekday: 5 }, "UTC", from)
    assert.equal(next.toISOString(), "2026-01-16T09:00:00.000Z")
  })
})

describe("describeSchedule", () => {
  it("renders daily and weekly cadence", () => {
    assert.equal(describeSchedule({ kind: "daily", runAt: "09:00" }), "Every day at 09:00")
    assert.equal(describeSchedule({ kind: "weekly", runAt: "17:00", weekday: 1 }), "Every Monday at 17:00")
  })
})
