// Request helpers shared by the API handlers.

import { CONSOLE_PATH } from "../ui/paths.ts"

// The address of the person making the request. X-Forwarded-For is only partly trustworthy: a client can put
// anything at the front of it, and each proxy appends the address it saw at the end. So the first entry must
// never be used for rate limits. Cloudflare (which fronts Render) overwrites its own header, so that wins;
// otherwise count in from the right by the number of proxies we run behind (TRUSTED_PROXY_HOPS, default 1).
export function clientIp(request: Request): string {
  const headers = request.headers
  const cloudflare = headers.get("cf-connecting-ip")?.trim()
  if (cloudflare) return cloudflare
  const trueClient = headers.get("true-client-ip")?.trim()
  if (trueClient) return trueClient
  const chain = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
  const hops = Math.max(1, Math.floor(Number(process.env.TRUSTED_PROXY_HOPS ?? 1)) || 1)
  return chain[chain.length - hops] ?? headers.get("x-real-ip")?.trim() ?? "unknown"
}

// Reads a request body but gives up (null) once it is larger than `max` bytes, so nobody can make the server
// buffer an arbitrarily large payload.
export async function readLimitedText(request: Request, max: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length"))
  if (Number.isFinite(declared) && declared > max) return null
  if (!request.body) return ""
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString("utf8")
}

// In-memory sliding window per key. `hit` records an event, `count` says how many fall inside the window.
export function windowLimiter(windowMs: number, maxKeys = 5000) {
  const hits = new Map<string, number[]>()
  const recent = (key: string) => {
    const now = Date.now()
    const list = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
    if (!hits.has(key) && hits.size >= maxKeys) {
      // Bound memory by dropping the oldest key only. Clearing the whole map would let anyone who can mint
      // many distinct keys reset every other person's limit.
      const oldest = hits.keys().next()
      if (!oldest.done) hits.delete(oldest.value)
    }
    hits.set(key, list)
    return list
  }
  return {
    count: (key: string) => recent(key).length,
    hit: (key: string) => void recent(key).push(Date.now()),
    reset: (key: string) => void hits.delete(key),
  }
}

// Hosts a legitimate browser request can name as its origin: what the proxy forwards, the Host header, and the
// configured public URL.
function allowedHosts(request: Request) {
  const hosts = new Set<string>()
  const add = (value: string | null | undefined) => {
    if (value) hosts.add(value.split(",")[0].trim().toLowerCase())
  }
  add(new URL(request.url).host)
  add(request.headers.get("host"))
  add(request.headers.get("x-forwarded-host"))
  try {
    if (process.env.BETTER_AUTH_URL) add(new URL(process.env.BETTER_AUTH_URL).host)
  } catch {}
  return hosts
}

// Routes that check the caller some other way: Better Auth validates its own origin, and Discord's endpoint is signed.
const SELF_AUTHENTICATED = ["/api/auth/", "/api/discord/interactions"]

// Defence in depth on top of SameSite cookies: every state-changing request (the Console API and the native form
// posts such as /login, /plan and /logout) must come from our own pages. Requests without an Origin (scripts
// using the bearer key) are allowed unless the browser marks them cross-site.
export function isCrossSiteWrite(request: Request, pathname: string) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return false
  if (SELF_AUTHENTICATED.some((prefix) => pathname.startsWith(prefix))) return false
  const origin = request.headers.get("origin")
  if (origin) {
    try {
      return !allowedHosts(request).has(new URL(origin).host.toLowerCase())
    } catch {
      return true
    }
  }
  if (request.headers.get("authorization")) return false
  const site = request.headers.get("sec-fetch-site")
  return Boolean(site) && site !== "same-origin" && site !== "none"
}

// A same-site path to send someone to after login, or the fallback. Browsers read a backslash as a slash, so
// "/\\evil.com" would otherwise act like "//evil.com" and leave the site; control characters are refused too.
export function safeNextPath(raw: unknown, fallback = CONSOLE_PATH): string {
  if (typeof raw !== "string" || raw.length > 2000) return fallback
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return fallback
  if (/[\u0000-\u001f\u007f]/.test(raw)) return fallback
  return raw
}

// Reads a fetch Response body as text but stops after `max` bytes, so a huge or endless body cannot fill memory.
export async function readResponseText(response: Response, max: number): Promise<{ text: string; truncated: boolean }> {
  if (!response.body) return { text: "", truncated: false }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  let truncated = false
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      chunks.push(value.subarray(0, value.byteLength - (size - max)))
      truncated = true
      await reader.cancel().catch(() => {})
      break
    }
    chunks.push(value)
  }
  return { text: Buffer.concat(chunks).toString("utf8"), truncated }
}
