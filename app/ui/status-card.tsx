import type { Handle } from "remix/component"

import type { SystemStatus } from "../lib/frames.ts"

/** Server-rendered body of the system-status frame (GET /frames/status). */
export function StatusCard(handle: Handle<{ status: SystemStatus }>) {
  return () => {
    const { status } = handle.props
    const ok = status.overall === "operational"
    return (
      <div class={ok ? "status-card ok" : "status-card degraded"} role="status">
        <p class="status-line">
          <span class="status-dot" aria-hidden="true" />
          {status.label}
        </p>
        {ok ? null : (
          <ul class="status-issues">
            {status.components
              .filter((component) => component.status !== "operational")
              .map((component) => (
                <li key={component.name}>
                  {component.name}: {component.detail}
                </li>
              ))}
          </ul>
        )}
      </div>
    )
  }
}
