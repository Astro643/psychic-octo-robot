import assert from "node:assert/strict"
import { afterEach, describe, it, mock } from "node:test"

import { clientIp, isCrossSiteWrite, readLimitedText, windowLimiter } from "../app/lib/net.ts"

const req = (headers: Record<string, string> = {}, init: RequestInit = {}, url = "https://app.test/") =>
  new Request(url, { headers, ...init })

describe("clientIp", () => {
  afterEach(() => {
    delete process.env.TRUSTED_PROXY_HOPS
  })

  it("ignores the client-controlled front of X-Forwarded-For", () => {
    assert.equal(clientIp(req({ "x-forwarded-for": "6.6.6.6, 9.9.9.9" })), "9.9.9.9")
  })

  it("lets rotating the spoofed entry change nothing", () => {
    const a = clientIp(req({ "x-forwarded-for": "1.1.1.1, 9.9.9.9" }))
    const b = clientIp(req({ "x-forwarded-for": "2.2.2.2, 9.9.9.9" }))
    assert.equal(a, b)
  })

  it("prefers Cloudflare's header, then true-client-ip", () => {
    assert.equal(clientIp(req({ "cf-connecting-ip": "5.5.5.5", "x-forwarded-for": "1.1.1.1" })), "5.5.5.5")
    assert.equal(clientIp(req({ "true-client-ip": "4.4.4.4", "x-forwarded-for": "1.1.1.1" })), "4.4.4.4")
  })

  it("counts in from the right by TRUSTED_PROXY_HOPS", () => {
    process.env.TRUSTED_PROXY_HOPS = "2"
    assert.equal(clientIp(req({ "x-forwarded-for": "1.1.1.1, 2.2.2.2, 3.3.3.3" })), "2.2.2.2")
  })

  it("falls back to 'unknown'", () => {
    assert.equal(clientIp(req()), "unknown")
  })
})

describe("readLimitedText", () => {
  it("reads a small body", async () => {
    assert.equal(await readLimitedText(req({}, { method: "POST", body: "hello" }), 100), "hello")
  })

  it("returns an empty string when there is no body", async () => {
    assert.equal(await readLimitedText(req(), 100), "")
  })

  it("rejects when Content-Length already says it is too big", async () => {
    const r = req({ "content-length": "999999" }, { method: "POST", body: "tiny" })
    assert.equal(await readLimitedText(r, 100), null)
  })

  it("rejects an oversize body", async () => {
    assert.equal(await readLimitedText(req({}, { method: "POST", body: "a".repeat(5000) }), 1000), null)
  })

  it("rejects an oversize chunked body that declares no length", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 10; i++) controller.enqueue(new TextEncoder().encode("x".repeat(500)))
        controller.close()
      },
    })
    const r = new Request("https://app.test/", { method: "POST", body: stream, duplex: "half" } as RequestInit)
    assert.equal(await readLimitedText(r, 2000), null)
  })
})

describe("windowLimiter", () => {
  afterEach(() => mock.timers.reset())

  it("counts hits per key and resets", () => {
    const limiter = windowLimiter(60_000)
    limiter.hit("a")
    limiter.hit("a")
    limiter.hit("b")
    assert.equal(limiter.count("a"), 2)
    assert.equal(limiter.count("b"), 1)
    limiter.reset("a")
    assert.equal(limiter.count("a"), 0)
  })

  it("forgets hits once the window has passed", () => {
    mock.timers.enable({ apis: ["Date"], now: 1_000_000 })
    const limiter = windowLimiter(1000)
    limiter.hit("k")
    limiter.hit("k")
    assert.equal(limiter.count("k"), 2)
    mock.timers.tick(1001)
    assert.equal(limiter.count("k"), 0)
  })

  it("stays bounded in memory", () => {
    const limiter = windowLimiter(60_000, 3)
    for (const key of ["1", "2", "3", "4"]) limiter.hit(key)
    assert.equal(limiter.count("4"), 1)
    assert.equal(limiter.count("1"), 0)
  })
})

describe("isCrossSiteWrite", () => {
  const post = (path: string, headers: Record<string, string>) =>
    isCrossSiteWrite(new Request(`https://app.test${path}`, { method: "POST", headers }), path)

  afterEach(() => {
    delete process.env.BETTER_AUTH_URL
  })

  it("allows a write from our own origin", () => {
    assert.equal(post("/api/controller/chat", { origin: "https://app.test" }), false)
  })

  it("blocks a write from another origin", () => {
    assert.equal(post("/api/controller/chat", { origin: "https://evil.test" }), true)
  })

  it("blocks a malformed Origin", () => {
    assert.equal(post("/api/controller/chat", { origin: "not a url" }), true)
  })

  it("blocks writes the browser itself marks cross-site", () => {
    assert.equal(post("/api/controller/chat", { "sec-fetch-site": "cross-site" }), true)
  })

  it("allows scripts that use the bearer key", () => {
    assert.equal(post("/api/controller/chat", { authorization: "Bearer x" }), false)
  })

  it("accepts the configured public URL and forwarded host", () => {
    process.env.BETTER_AUTH_URL = "https://public.example"
    assert.equal(post("/api/controller/chat", { origin: "https://public.example" }), false)
    assert.equal(post("/api/controller/chat", { origin: "https://fwd.example", "x-forwarded-host": "fwd.example" }), false)
  })

  it("never blocks reads, and leaves other routes to their own checks", () => {
    const get = new Request("https://app.test/api/controller/discord", { headers: { origin: "https://evil.test" } })
    assert.equal(isCrossSiteWrite(get, "/api/controller/discord"), false)
    assert.equal(post("/api/discord/interactions", { origin: "https://discord.com" }), false)
    assert.equal(post("/api/auth/sign-in/email", { origin: "https://evil.test" }), false)
  })
})
