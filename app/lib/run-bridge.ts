// Run bridge: lets a sandbox_exec script call the run's READ-ONLY tools from inside the
// box ("code-as-action"). The model writes one script that loops over lookups instead of
// spending a model turn per call; the script reaches back through `controller-call`, a
// helper installed into the sandbox on first exec.
//
// Security shape:
// - Only PARALLEL_SAFE_TOOLS are reachable — pure reads that can never need approval, so
//   nothing a script does bypasses the human-approval path for writes.
// - Auth is a per-run HMAC token (derived from BETTER_AUTH_SECRET, stable across restarts
//   so a reaped-and-recreated box keeps working). It is baked into the helper file inside
//   the box — the same trust level as the commands the run already executes there.
// - The executor is the run's own `execute` closure, so guild scoping, plan tier checks
//   (PREMIUM_TOOLS), and per-call tool validation all still apply.
// - Calls are capped per run; untrusted results (Discord reads, web search) taint the run
//   exactly as if the model had called them directly.
// - In-memory registry: like the Steel gate, the bridge lives in this process. If the run
//   is not on this instance the endpoint answers 404 and scripts degrade to plain shell.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import type { AgentToolCall, AgentToolResult } from "./agent-tools.ts";
import { PARALLEL_SAFE_TOOLS } from "./tool-rules.ts";

export const BRIDGE_TOOLS = PARALLEL_SAFE_TOOLS;

const envInt = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
};

// Read calls one run may make through the bridge. Generous for scripts, bounded against loops.
export const BRIDGE_MAX_CALLS = envInt("RUN_BRIDGE_MAX_CALLS", 100);

const secret = () => process.env.BETTER_AUTH_SECRET ?? "dev-only-insecure-secret-do-not-use-in-prod";

// Deterministic per run: no storage needed, and a box recreated after a restart still works.
export function bridgeToken(runId: string): string {
  return createHmac("sha256", secret()).update(`run-bridge:${runId}`).digest("hex");
}

export function bridgeTokenOk(runId: string, token: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(token), digest(bridgeToken(runId)));
}

export interface BridgeEntry {
  execute: (call: AgentToolCall) => Promise<AgentToolResult>;
  // Marks the run tainted when a bridge call returns untrusted content (Discord reads, web
  // search) — the same rule the runner applies to direct calls.
  onTaint: () => void;
  calls: number;
}

const bridges = new Map<string, BridgeEntry>();

export function registerRunBridge(runId: string, entry: Omit<BridgeEntry, "calls">) {
  bridges.set(runId, { ...entry, calls: 0 });
}

export function unregisterRunBridge(runId: string) {
  bridges.delete(runId);
}

export function bridgeEntry(runId: string): BridgeEntry | undefined {
  return bridges.get(runId);
}

// The app's public base URL — where the sandbox calls back. BETTER_AUTH_URL is the canonical
// public origin already required for auth links.
export function bridgeBaseUrl(): string | null {
  const raw = process.env.BETTER_AUTH_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

// Hostname of the app, for the Free-plan sandbox egress allowlist (the bridge is the only
// non-registry host a free box needs).
export function bridgeHost(): string | null {
  const base = bridgeBaseUrl();
  if (!base) return null;
  try {
    return new URL(base).hostname.toLowerCase();
  } catch {
    return null;
  }
}

// Bash prefix for runExecTool: installs /usr/local/bin/controller-call + its config on first
// use, then runs the model's command. Returns "" when no public URL is configured (local dev
// without a reachable origin) — the script then just has no bridge, same as before.
export function bridgeEnsurePrefix(runId: string): string {
  const base = bridgeBaseUrl();
  if (!base) return "";
  const config = JSON.stringify({
    url: `${base}/api/internal/run-tool`,
    run_id: runId,
    token: bridgeToken(runId),
  });
  const helper = `#!/usr/bin/env node
"use strict";
const fs = require("fs");
const cfg = JSON.parse(fs.readFileSync("/opt/controller-bridge.json", "utf8"));
const tool = process.argv[2];
let args = {};
try { args = process.argv[3] ? JSON.parse(process.argv[3]) : {}; }
catch (e) { console.error("controller-call: arguments must be a JSON object:", e.message); process.exit(2); }
if (!tool) { console.error("usage: controller-call <tool> '<json-args>'"); process.exit(2); }
fetch(cfg.url, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ run_id: cfg.run_id, token: cfg.token, tool, arguments: args }),
})
  .then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { console.error("controller-call:", j.detail || ("HTTP " + r.status)); process.exit(1); }
    process.stdout.write(typeof j.output === "string" ? j.output : JSON.stringify(j));
  })
  .catch((e) => { console.error("controller-call:", e.message); process.exit(1); });
`;
  const install = [
    `mkdir -p /opt`,
    `cat > /opt/controller-bridge.json <<'BRIDGE_JSON'`,
    config,
    `BRIDGE_JSON`,
    `cat > /usr/local/bin/controller-call <<'BRIDGE_JS'`,
    helper.trimEnd(),
    `BRIDGE_JS`,
    `chmod +x /usr/local/bin/controller-call`,
  ].join("\n");
  return `command -v controller-call >/dev/null 2>&1 || { ${install}\n}; `;
}
