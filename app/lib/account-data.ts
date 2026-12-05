// Self-service data deletion. Anything still running is cancelled first (and its sandbox and browser session shut
// down), so deleting history or an account never leaves a run working on a server for someone who has left.
import { activeRunIdsFor, deleteAccountData, deleteFinishedRunsFor, requestRunCancel } from "./db.ts"
import { endRunBox } from "./box.ts"
import { closeBrowserTab } from "./agent-tools.ts"
import { resolveRunControl } from "./runner.ts"

async function stopActiveRuns(userId: string) {
  for (const runId of await activeRunIdsFor(userId)) {
    await requestRunCancel(runId)
    resolveRunControl(runId) // wakes a run that is waiting for an approval
    closeBrowserTab(runId)
    await endRunBox(runId).catch(() => {})
  }
}

// Deletes every run (prompts, plans, step logs, results). Returns how many were removed.
export async function deleteRunHistory(userId: string): Promise<number> {
  await stopActiveRuns(userId)
  return deleteFinishedRunsFor(userId)
}

// Deletes the account and everything stored for it.
export async function deleteAccount(userId: string, email: string): Promise<void> {
  await stopActiveRuns(userId)
  await deleteAccountData(userId, email)
}
