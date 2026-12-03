// The sandbox provider allows a limited number of sandboxes at once (one, on the current plan), but many people
// can be running tasks. Giving everyone the same sandbox would let one person see or break another's work, and the
// network rules (Free is restricted, Trial is open) are fixed per sandbox. So each run keeps its own sandbox and the
// runs take turns: a run holds a slot while it is using the shell, gives it up after a short idle gap or a maximum
// hold, and its sandbox is torn down when it does. Waiting runs are served fairly by person, not by who asked most.
// No imports, so it can be tested with fake timers.

export interface GateOptions {
  slots: number
  idleMs: number // a holder that stops running commands this long gives its slot up
  maxHoldMs: number // a holder keeps its slot at most this long while others are waiting
  maxWaitMs: number // how long a run waits for a turn before being told the sandbox is busy
  evict: (runId: string) => void | Promise<void> // tears down the sandbox of a run that loses its slot
}

interface Holder {
  userId: string
  since: number
  idle: ReturnType<typeof setTimeout>
  evicting: boolean
}

interface Waiter {
  runId: string
  userId: string
  timer: ReturnType<typeof setTimeout>
  resolve: (granted: boolean) => void
}

export class SandboxGate {
  private holders = new Map<string, Holder>()
  private waiters: Waiter[] = []
  private served = new Map<string, number>() // person -> order of their most recent turn
  private turn = 0
  private busy = new Set<string>() // runs with a command in flight: never idle, never evicted mid-command

  private opts: GateOptions

  constructor(opts: GateOptions) {
    this.opts = opts
  }

  snapshot() {
    return { active: this.holders.size, waiting: this.waiters.length }
  }

  // Resolves true when the run holds a slot (and may use the shell), false when it waited too long.
  acquire(runId: string, userId: string): Promise<boolean> {
    const held = this.holders.get(runId)
    if (held && !held.evicting) {
      this.touch(runId)
      return Promise.resolve(true)
    }
    if (this.holders.size < this.opts.slots && this.waiters.length === 0) {
      this.grant(runId, userId)
      return Promise.resolve(true)
    }
    return new Promise<boolean>((resolve) => {
      const waiter: Waiter = {
        runId,
        userId,
        resolve,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((w) => w !== waiter)
          resolve(false)
        }, this.opts.maxWaitMs),
      }
      this.waiters.push(waiter)
    })
  }

  // Call after every command. Keeps the slot alive, unless the run has held it too long while others wait: then
  // the slot is handed over and false is returned (the command that just finished is not affected).
  touch(runId: string): boolean {
    const holder = this.holders.get(runId)
    if (!holder || holder.evicting) return false
    if (this.busy.has(runId)) return true // a command is running: it is not idle and must not be evicted
    if (Date.now() - holder.since > this.opts.maxHoldMs && this.waiters.length > 0) {
      void this.evict(runId)
      return false
    }
    clearTimeout(holder.idle)
    holder.idle = this.idleTimer(runId)
    return true
  }

  // A command is about to run inside the slot: pause the idle countdown so a
  // long command is not evicted halfway through. Pair with endActivity.
  beginActivity(runId: string) {
    const holder = this.holders.get(runId)
    if (!holder || holder.evicting) return
    this.busy.add(runId)
    clearTimeout(holder.idle)
  }

  // The command finished: resume the idle countdown from a full idle period.
  endActivity(runId: string) {
    if (!this.busy.delete(runId)) return
    const holder = this.holders.get(runId)
    if (holder && !holder.evicting) holder.idle = this.idleTimer(runId)
  }

  // The run is over (or its sandbox is gone): free its slot and drop it from the queue.
  release(runId: string) {
    this.busy.delete(runId)
    const holder = this.holders.get(runId)
    if (holder) {
      clearTimeout(holder.idle)
      this.holders.delete(runId)
    }
    for (const waiter of this.waiters.filter((w) => w.runId === runId)) {
      clearTimeout(waiter.timer)
      waiter.resolve(false)
    }
    this.waiters = this.waiters.filter((w) => w.runId !== runId)
    this.grantWaiting()
  }

  private idleTimer(runId: string) {
    const timer = setTimeout(() => void this.evict(runId), this.opts.idleMs)
    ;(timer as { unref?: () => void }).unref?.()
    return timer
  }

  private grant(runId: string, userId: string) {
    this.holders.set(runId, { userId, since: Date.now(), idle: this.idleTimer(runId), evicting: false })
    this.served.set(userId, ++this.turn)
    if (this.served.size > 5000) this.served.clear()
  }

  // The sandbox is torn down first and the slot is only freed afterwards, so the next run never tries to create
  // a sandbox while the provider still counts the old one.
  private async evict(runId: string) {
    const holder = this.holders.get(runId)
    if (!holder || holder.evicting) return
    holder.evicting = true
    clearTimeout(holder.idle)
    try {
      await this.opts.evict(runId)
    } catch {}
    this.release(runId)
  }

  // Free slots go to whoever waited and was served least recently, so one person with many runs cannot starve others.
  private grantWaiting() {
    while (this.holders.size < this.opts.slots && this.waiters.length > 0) {
      let best = 0
      for (let i = 1; i < this.waiters.length; i++) {
        if ((this.served.get(this.waiters[i].userId) ?? 0) < (this.served.get(this.waiters[best].userId) ?? 0)) best = i
      }
      const [next] = this.waiters.splice(best, 1)
      clearTimeout(next.timer)
      this.grant(next.runId, next.userId)
      next.resolve(true)
    }
  }
}
