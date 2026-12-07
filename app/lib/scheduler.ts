// Scheduled-run sweeper. Runs every minute from server.ts: claims each due schedule
// (the claim itself advances next_run_at, so a crash mid-fire never double-runs),
// builds a fresh plan with the same pipeline the Console preview uses, and starts
// the run inside the person's normal daily cap. Free users get scheduled runs too —
// the cap and the free tool restrictions still apply inside the run itself.

import { generateAgentPlan } from "./agent.ts";
import { claimSchedule, createRunWithinLimit, discordLinkFor, dueSchedules, getPlanInfo, type ScheduleRow } from "./db.ts";
import { fetchGuildEntities } from "./fastlane.ts";
import {
  findUnknownReferences,
  resolvePlanReferences,
  unresolvedReferenceMessage,
  unknownReferenceMessage,
} from "./plan-check.ts";
import { startAgentRun } from "./runner.ts";
import { nextRunAt, type ScheduleSpec } from "./schedules.ts";
import { dailyRunLimit, planKind } from "./tier.ts";

const specOf = (row: ScheduleRow): ScheduleSpec => ({
  kind: row.kind === "weekly" ? "weekly" : "daily",
  runAt: row.run_at,
  weekday: row.weekday ?? undefined,
});

async function fireSchedule(row: ScheduleRow) {
  const spec = specOf(row);
  // Claim first: the UPDATE only succeeds for the sweeper that moves next_run_at forward.
  if (!(await claimSchedule(row.id, row.next_run_at, nextRunAt(spec, row.tz)))) return;

  try {
    const info = await getPlanInfo(row.user_id);
    const kind = info ? planKind({ plan: info.plan, trialEndsAt: info.trialEndsAt }) : null;
    if (!kind) return; // no plan in force — the schedule stays but nothing runs

    const discordConnected = Boolean(await discordLinkFor(row.user_id).catch(() => null));
    const guildId = discordConnected
      ? (await discordLinkFor(row.user_id).catch(() => null))?.guild_id ?? null
      : null;
    const result = await generateAgentPlan(row.prompt, {
      discordConnected,
      plan: kind === "free" ? "free" : "full",
      guildEntities: guildId ? () => fetchGuildEntities(guildId) : undefined,
    });
    if (result.type !== "plan") return; // the model answered instead of planning — nothing to run

    // Same reference resolution the execute endpoint applies to model-written plans.
    let plan = result;
    if (plan.steps.some((step) => step.tool.startsWith("discord_")) && guildId) {
      const entities = await fetchGuildEntities(guildId).catch(() => null);
      if (entities) {
        const resolved = resolvePlanReferences(plan.steps, entities);
        if (resolved.unresolved.length || findUnknownReferences(resolved.steps, entities).length) {
          console.warn(`[schedule] ${row.id}: plan references no longer resolve; skipping`);
          return;
        }
        plan = { ...plan, steps: resolved.steps };
      }
    }

    const runId = crypto.randomUUID();
    const created = await createRunWithinLimit(runId, row.user_id, "agent", plan.prompt, plan, dailyRunLimit(kind));
    if (!created) {
      console.warn(`[schedule] ${row.id}: daily run cap reached; skipping this occurrence`);
      return;
    }
    startAgentRun(runId);
    console.log(`[schedule] ${row.id}: started run ${runId} for user ${row.user_id}`);
  } catch (error) {
    console.error(`[schedule] ${row.id} failed:`, error);
  }
}

// One sweep pass. Errors on a single schedule never stop the others.
export async function sweepSchedules() {
  const due = await dueSchedules();
  for (const row of due) {
    await fireSchedule(row).catch((error) => console.error(`[schedule] ${row.id} crashed:`, error));
  }
}
