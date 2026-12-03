import assert from "node:assert/strict"
import { afterEach, beforeEach, describe, it, mock } from "node:test"

import { SandboxGate } from "../app/lib/sandbox-gate.ts"

const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

describe("SandboxGate", () => {
  let evicted: string[]
  const make = (over: Partial<ConstructorParameters<typeof SandboxGate>[0]> = {}) =>
    new SandboxGate({
      slots: 1,
      idleMs: 30_000,
      maxHoldMs: 180_000,
      maxWaitMs: 150_000,
      evict: (runId) => void evicted.push(runId),
      ...over,
    })

  beforeEach(() => {
    evicted = []
    mock.timers.enable({ apis: ["setTimeout", "Date"], now: 1_000_000 })
  })
  afterEach(() => mock.timers.reset())

  it("grants a free slot immediately", async () => {
    const gate = make()
    assert.equal(await gate.acquire("r1", "alice"), true)
    assert.deepEqual(gate.snapshot(), { active: 1, waiting: 0 })
  })

  it("lets the same run keep using its slot", async () => {
    const gate = make()
    await gate.acquire("r1", "alice")
    assert.equal(await gate.acquire("r1", "alice"), true)
    assert.deepEqual(gate.snapshot(), { active: 1, waiting: 0 })
  })

  it("makes a second run wait until the first releases", async () => {
    const gate = make()
    await gate.acquire("r1", "alice")
    let granted: boolean | undefined
    void gate.acquire("r2", "bob").then((g) => (granted = g))
    await flush()
    assert.equal(granted, undefined)
    assert.deepEqual(gate.snapshot(), { active: 1, waiting: 1 })
    gate.release("r1")
    await flush()
    assert.equal(granted, true)
    assert.deepEqual(gate.snapshot(), { active: 1, waiting: 0 })
  })

  it("gives the slot up after an idle gap and tears the sandbox down", async () => {
    const gate = make()
    await gate.acquire("r1", "alice")
    let bob: boolean | undefined
    void gate.acquire("r2", "bob").then((g) => (bob = g))
    mock.timers.tick(30_001)
    await flush()
    assert.deepEqual(evicted, ["r1"])
    assert.equal(bob, true)
  })

  it("keeps the slot while the run keeps working", async () => {
    const gate = make()
    await gate.acquire("r1", "alice")
    for (let i = 0; i < 5; i++) {
      mock.timers.tick(20_000)
      assert.equal(gate.touch("r1"), true)
    }
    await flush()
    assert.deepEqual(evicted, [])
  })

  it("takes the slot back from a run that holds it too long, but only when someone is waiting", async () => {
    const gate = make({ idleMs: 1_000_000 })
    await gate.acquire("r1", "alice")
    mock.timers.tick(200_000)
    assert.equal(gate.touch("r1"), true, "nobody is waiting, so keep going")
    let bob: boolean | undefined
    void gate.acquire("r2", "bob").then((g) => (bob = g))
    await flush()
    assert.equal(gate.touch("r1"), false, "bob is waiting and alice has held it past the limit")
    await flush()
    assert.deepEqual(evicted, ["r1"])
    assert.equal(bob, true)
  })

  it("keeps the slot occupied until the sandbox is actually gone", async () => {
    let finishTeardown!: () => void
    const gate = make({ evict: () => new Promise<void>((resolve) => (finishTeardown = resolve)) })
    await gate.acquire("r1", "alice")
    let bob: boolean | undefined
    void gate.acquire("r2", "bob").then((g) => (bob = g))
    mock.timers.tick(30_001)
    await flush()
    assert.equal(bob, undefined, "the old sandbox is still being removed")
    finishTeardown()
    await flush()
    assert.equal(bob, true)
  })

  it("does not leak the slot if teardown fails", async () => {
    const gate = make({
      evict: () => {
        throw new Error("provider error")
      },
    })
    await gate.acquire("r1", "alice")
    let bob: boolean | undefined
    void gate.acquire("r2", "bob").then((g) => (bob = g))
    mock.timers.tick(30_001)
    await flush()
    assert.equal(bob, true)
  })

  it("serves people fairly: someone who has not had a turn goes before a person with several runs", async () => {
    const gate = make()
    await gate.acquire("a1", "alice")
    const order: string[] = []
    void gate.acquire("a2", "alice").then((g) => g && order.push("a2"))
    void gate.acquire("b1", "bob").then((g) => g && order.push("b1"))
    await flush()
    gate.release("a1")
    await flush()
    assert.deepEqual(order, ["b1"], "bob jumps ahead of alice's second run")
    gate.release("b1")
    await flush()
    assert.deepEqual(order, ["b1", "a2"])
  })

  it("tells a run the sandbox is busy after waiting too long, and forgets it", async () => {
    const gate = make()
    await gate.acquire("r1", "alice")
    let bob: boolean | undefined
    void gate.acquire("r2", "bob").then((g) => (bob = g))
    mock.timers.tick(150_001)
    await flush()
    assert.equal(bob, false)
    assert.equal(gate.snapshot().waiting, 0)
  })

  it("drops a run from the queue when it ends while waiting", async () => {
    const gate = make()
    await gate.acquire("r1", "alice")
    let bob: boolean | undefined
    void gate.acquire("r2", "bob").then((g) => (bob = g))
    await flush()
    gate.release("r2")
    await flush()
    assert.equal(bob, false)
    assert.deepEqual(gate.snapshot(), { active: 1, waiting: 0 })
  })

  it("supports more than one slot when the plan allows it", async () => {
    const gate = make({ slots: 2 })
    assert.equal(await gate.acquire("r1", "alice"), true)
    assert.equal(await gate.acquire("r2", "bob"), true)
    let carol: boolean | undefined
    void gate.acquire("r3", "carol").then((g) => (carol = g))
    await flush()
    assert.equal(carol, undefined)
    gate.release("r1")
    await flush()
    assert.equal(carol, true)
  })

  it("does not evict a run while a command is in flight, then idles normally after", async () => {
    const gate = make()
    await gate.acquire("r1", "alice")
    gate.beginActivity("r1")
    void gate.acquire("r2", "bob")
    mock.timers.tick(200_000) // a long command: past idle AND max-hold limits
    await flush()
    assert.deepEqual(evicted, [], "the sandbox must survive the command")
    assert.equal(gate.touch("r1"), true, "a command in flight is never evicted for max hold")
    gate.endActivity("r1")
    mock.timers.tick(30_001)
    await flush()
    assert.deepEqual(evicted, ["r1"], "once the command ends the idle countdown resumes")
  })

  it("ignores begin/end activity for runs it does not hold", async () => {
    const gate = make()
    gate.beginActivity("nope")
    gate.endActivity("nope")
    assert.equal(await gate.acquire("r1", "alice"), true)
  })

  it("ignores touch and release for runs it does not know", () => {
    const gate = make()
    assert.equal(gate.touch("nope"), false)
    assert.doesNotThrow(() => gate.release("nope"))
  })
})
