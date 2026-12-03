import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import { canClaimTrial, effectivePlan, TRIAL_DAYS } from "../app/lib/tier.ts"

const day = 86_400_000

describe("effectivePlan", () => {
  it("is null for nobody and for users with no plan", () => {
    assert.equal(effectivePlan(null), null)
    assert.equal(effectivePlan(undefined), null)
    assert.equal(effectivePlan({}), null)
  })

  it("passes a free plan through", () => {
    assert.equal(effectivePlan({ plan: "free" }), "free")
  })

  it("keeps an active trial", () => {
    assert.equal(effectivePlan({ plan: "trial", trialEndsAt: new Date(Date.now() + day) }), "trial")
    assert.equal(effectivePlan({ plan: "trial", trialEndsAt: new Date(Date.now() + day).toISOString() }), "trial")
  })

  it("treats an expired trial as no plan, even before the hourly sweeper runs", () => {
    assert.equal(effectivePlan({ plan: "trial", trialEndsAt: new Date(Date.now() - 1000) }), null)
  })
})

describe("trial", () => {
  it("can be claimed once per account", () => {
    assert.equal(canClaimTrial({ trialUsed: false }), true)
    assert.equal(canClaimTrial(null), true)
    assert.equal(canClaimTrial({ trialUsed: true }), false)
  })

  it("lasts a positive whole number of days", () => {
    assert.ok(Number.isInteger(TRIAL_DAYS) && TRIAL_DAYS > 0)
  })
})

import { afterEach } from "node:test"
import { dailyRunLimit, intFromEnv, planKind, sandboxSecondsPerDay } from "../app/lib/tier.ts"

describe("plan caps", () => {
  afterEach(() => {
    for (const name of ["FREE_RUNS_PER_DAY", "TRIAL_RUNS_PER_DAY", "FREE_SANDBOX_MINUTES_PER_DAY", "TRIAL_SANDBOX_MINUTES_PER_DAY"]) {
      delete process.env[name]
    }
  })

  it("has sensible defaults, with Trial allowed more than Free but not unlimited", () => {
    assert.equal(dailyRunLimit("free"), 10)
    assert.equal(dailyRunLimit("trial"), 100)
    assert.equal(sandboxSecondsPerDay("free"), 10 * 60)
    assert.equal(sandboxSecondsPerDay("trial"), 30 * 60)
    assert.ok(dailyRunLimit("trial") > dailyRunLimit("free"))
    assert.ok(Number.isFinite(dailyRunLimit("trial")))
  })

  it("can be changed from the environment without a deploy", () => {
    process.env.TRIAL_RUNS_PER_DAY = "25"
    process.env.FREE_SANDBOX_MINUTES_PER_DAY = "3"
    assert.equal(dailyRunLimit("trial"), 25)
    assert.equal(sandboxSecondsPerDay("free"), 180)
  })

  it("ignores nonsense settings instead of removing the cap", () => {
    for (const bad of ["", "abc", "-5", "0", "NaN"]) {
      process.env.TRIAL_RUNS_PER_DAY = bad
      assert.equal(dailyRunLimit("trial"), 100, bad)
    }
    assert.equal(intFromEnv("NOT_SET_ANYWHERE", 7), 7)
  })

  it("works out which cap applies, treating an expired trial as no plan", () => {
    assert.equal(planKind({ plan: "free" }), "free")
    assert.equal(planKind({ plan: "trial", trialEndsAt: new Date(Date.now() + day) }), "trial")
    assert.equal(planKind({ plan: "trial", trialEndsAt: new Date(Date.now() - 1000) }), null)
    assert.equal(planKind(null), null)
  })
})
