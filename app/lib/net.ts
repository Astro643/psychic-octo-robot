// Request helpers shared by the API handlers.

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
    if (!hits.has(key) && hits.size >= maxKeys) hits.clear() // bound memory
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

// Defence in depth on top of SameSite cookies: a state-changing call from the Console API must come from our own
// pages. Requests without an Origin (scripts using the bearer key) are allowed unless the browser marks them
// cross-site. Better Auth checks its own routes, and Discord's endpoint is signed.
export function isCrossSiteWrite(request: Request, pathname: string) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return false
  if (!pathname.startsWith("/api/controller/")) return false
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
