// Plan tiers. "trial" grants everything for TRIAL_DAYS then expires — the
// sweeper (expireTrials) nulls plan, and trialUsed keeps the trial card
// grayed out so it can only ever be claimed once per account.

export const TRIAL_DAYS = 30

export interface TierUser {
  plan?: string | null
  trialEndsAt?: string | Date | null
  trialUsed?: boolean | null
}

// The plan that is actually in force right now. An expired trial behaves as
// "no plan" even before the hourly sweeper nulls it in the database.
export function effectivePlan(user: TierUser | null | undefined): string | null {
  const plan = user?.plan ?? null
  if (plan !== "trial") return plan
  const ends = user?.trialEndsAt ? new Date(user.trialEndsAt) : null
  if (ends && ends.getTime() < Date.now()) return null
  return plan
}

export function canClaimTrial(user: TierUser | null | undefined) {
  return !user?.trialUsed
}

export type PlanKind = "free" | "trial"

// The plan that limits a user right now, or null when no plan limits apply to them.
export function planKind(user: TierUser | null | undefined): PlanKind | null {
  const plan = effectivePlan(user)
  return plan === "free" || plan === "trial" ? plan : null
}

export function intFromEnv(name: string, fallback: number) {
  const n = Number(process.env[name])
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}

// Usage caps per rolling day. The operator's bearer API key is exempt. All of them can be changed without a deploy.
export const dailyRunLimit = (kind: PlanKind) =>
  kind === "free" ? intFromEnv("FREE_RUNS_PER_DAY", 10) : intFromEnv("TRIAL_RUNS_PER_DAY", 100)

// Time a person's commands may run in the shared sandbox per day: it is the scarce resource.
export const sandboxSecondsPerDay = (kind: PlanKind) =>
  60 * (kind === "free" ? intFromEnv("FREE_SANDBOX_MINUTES_PER_DAY", 10) : intFromEnv("TRIAL_SANDBOX_MINUTES_PER_DAY", 30))
