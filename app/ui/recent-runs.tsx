import type { Handle } from "remix/component"

import { STATUS_LABELS } from "../lib/frames.ts"
import type { RunSummary } from "../lib/frames.ts"

/** Server-rendered body of the dashboard's Recent runs frame (GET /frames/runs). */
export function RecentRuns(handle: Handle<{ runs: RunSummary[] }>) {
  return () => {
    const { runs } = handle.props
    if (runs.length === 0) return <p class="runs-empty">No runs yet. Describe a goal in the Console to start one.</p>
    return (
      <ul class="runs-list">
        {runs.map((run) => (
          <li key={run.id} data-status={run.status}>
            <span class="run-prompt">{run.prompt}</span>
            <span class="run-meta">
              {STATUS_LABELS[run.status] ?? run.status}
              {run.updated ? (
                <>
                  {" · "}
                  <time datetime={run.updated}>{run.updated.slice(0, 16).replace("T", " ") + " UTC"}</time>
                </>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    )
  }
}
