import { ModalClient, type Sandbox as ModalSandbox } from "modal"

// Thin wrapper over the Modal JS SDK for per-run sandboxes. All policy (usage
// caps, the fairness gate, egress decisions, the stored sandbox name) stays in
// box.ts; this file only talks to Modal. Auth comes from MODAL_TOKEN_ID and
// MODAL_TOKEN_SECRET, which the SDK reads itself.

const APP_NAME = "controller-sandboxes"
const IMAGE = "node:22-bookworm"
const MAX_LIFETIME_MS = 15 * 60_000 // backstop so a crashed process cannot leak a running sandbox
const IDLE_TIMEOUT_MS = 5 * 60_000

let clientPromise: Promise<ModalClient> | null = null
const modalClient = () =>
  (clientPromise ??= Promise.resolve().then(() => new ModalClient()))

async function modalApp() {
  const client = await modalClient()
  return client.apps.fromName(APP_NAME, { createIfMissing: true })
}

// A still-running sandbox with this name, or null when it is gone (idle/timeout
// reaped it, or the run never had one).
export async function modalFindRunning(name: string): Promise<ModalSandbox | null> {
  try {
    const client = await modalClient()
    return await client.sandboxes.fromName(APP_NAME, name)
  } catch {
    return null
  }
}

export async function modalCreateSandbox(
  name: string,
  opts?: { allowlist?: string[]; runTag?: string },
): Promise<ModalSandbox> {
  const client = await modalClient()
  const app = await modalApp()
  const image = client.images.fromRegistry(IMAGE)
  // Modal matches exact hosts or `*.domain` wildcards; emit both so a bare domain
  // and its subdomains are covered.
  const allowlist = opts?.allowlist?.length
    ? opts.allowlist.flatMap((d) => [d, `*.${d}`])
    : undefined
  return client.sandboxes.create(app, image, {
    name,
    cpu: 1,
    memoryMiB: 1024,
    timeoutMs: MAX_LIFETIME_MS,
    idleTimeoutMs: IDLE_TIMEOUT_MS,
    outboundDomainAllowlist: allowlist,
    tags: { app: "controller", run: opts?.runTag ?? "" },
  })
}

const MAX_STREAM_CHARS = 200_000 // per stream; a command that prints more is cut here instead of filling memory

// Reads a process stream up to a cap. The rest is discarded as it arrives, so `yes` or a runaway log cannot
// grow this process's memory while the command runs.
async function readCapped(stream: ReadableStream<string>): Promise<string> {
  const reader = stream.getReader()
  let out = ""
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      // Once full, keep draining (and discarding) so the process is not blocked on a full pipe.
      if (out.length < MAX_STREAM_CHARS) out += value.slice(0, MAX_STREAM_CHARS - out.length)
    }
  } catch {
    // a broken stream ends the read; what arrived so far is still returned
  } finally {
    reader.releaseLock()
  }
  return out
}

export async function modalExec(
  sandbox: ModalSandbox,
  command: string,
  timeoutMs: number,
): Promise<{ ok: boolean; output: string }> {
  // bash, not sh: the image's /bin/sh is dash, and the syntax check that runs before this uses bash.
  const proc = await sandbox.exec(["bash", "-c", command], {
    timeoutMs,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, code] = await Promise.all([
    readCapped(proc.stdout),
    readCapped(proc.stderr),
    proc.wait().catch(() => -1),
  ])
  return {
    ok: code === 0,
    output: [stdout, stderr].filter(Boolean).join("\n"),
  }
}

export async function modalTerminate(name: string) {
  const found = await modalFindRunning(name)
  if (found) await found.terminate().catch(() => {})
}
