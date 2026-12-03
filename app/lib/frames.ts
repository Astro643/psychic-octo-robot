import type { RunRow } from "./db.ts"

// Shapes the two server-rendered frame regions (system status, recent runs) pass around.

export interface SystemStatus {
  overall: "operational" | "degraded"
  label: string
  updated: string
  components: { name: string; detail: string; status: "operational" | "outage" }[]
}

export interface RunSummary {
  id: string
  prompt: string
  status: string
  updated: string
}

const PROMPT_PREVIEW = 120

export function toRunSummary(run: RunRow): RunSummary {
  const prompt = run.prompt.replace(/\s+/g, " ").trim()
  const updated = run.updated_at ?? run.created_at
  return {
    id: run.id,
    prompt: prompt.length > PROMPT_PREVIEW ? prompt.slice(0, PROMPT_PREVIEW - 1) + "…" : prompt,
    status: run.status,
    updated: updated ? updated.toISOString() : "",
  }
}

export const STATUS_LABELS: Record<string, string> = {
  processing: "Running",
  awaiting_approval: "Approval required",
  completed: "Completed",
  failed: "Failed",
  cancelled: "Cancelled",
}
