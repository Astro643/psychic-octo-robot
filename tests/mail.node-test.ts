import assert from "node:assert/strict"
import { afterEach, beforeEach, describe, it, mock } from "node:test"

import { assertMailConfigured, escapeHtml, mailConfigured, sendMail } from "../app/lib/mail.ts"

describe("escapeHtml", () => {
  it("neutralizes markup, quotes and ampersands", () => {
    assert.equal(escapeHtml(`<a href="x">&'</a>`), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;")
  })

  it("stops a malicious display name becoming a link in an email", () => {
    const name = '<a href="https://evil.example">Click to verify</a>'
    assert.doesNotMatch(escapeHtml(name), /<a /)
  })

  it("leaves ordinary text alone", () => {
    assert.equal(escapeHtml("Ada Lovelace"), "Ada Lovelace")
  })
})

describe("sending mail through Maileroo", () => {
  beforeEach(() => {
    process.env.MAILEROO_API_KEY = "key"
    process.env.MAILEROO_FROM = "Controller <hello@example.com>"
  })
  afterEach(() => {
    mock.restoreAll()
    delete process.env.MAILEROO_API_KEY
    delete process.env.MAILEROO_FROM
  })

  const capture = (res: Response) => {
    const calls: { url: string; init: RequestInit }[] = []
    mock.method(globalThis, "fetch", async (url: string | URL, init: RequestInit) => {
      calls.push({ url: String(url), init })
      return res
    })
    return calls
  }

  it("is only configured when both settings exist", () => {
    assert.equal(mailConfigured(), true)
    delete process.env.MAILEROO_FROM
    assert.equal(mailConfigured(), false)
  })

  it("sends the right request, splitting 'Name <address>'", async () => {
    const calls = capture(new Response("{}", { status: 200 }))
    assert.equal(await sendMail({ to: "a@b.test", subject: "Hi", html: "<p>Hello</p>" }), true)
    assert.equal(calls[0].url, "https://smtp.maileroo.com/api/v2/emails")
    assert.equal((calls[0].init.headers as Record<string, string>)["X-Api-Key"], "key")
    const body = JSON.parse(String(calls[0].init.body))
    assert.deepEqual(body.from, { address: "hello@example.com", display_name: "Controller" })
    assert.deepEqual(body.to, { address: "a@b.test" })
    assert.equal(body.html, "<p>Hello</p>")
    assert.equal(body.plain, "Hello")
  })

  it("accepts a bare sender address", async () => {
    process.env.MAILEROO_FROM = "hello@example.com"
    const calls = capture(new Response("{}"))
    await sendMail({ to: "a@b.test", subject: "Hi", html: "x" })
    assert.deepEqual(JSON.parse(String(calls[0].init.body)).from, { address: "hello@example.com" })
  })

  it("reports failure instead of throwing", async () => {
    mock.method(console, "error", () => {})
    capture(new Response("bad key", { status: 401 }))
    assert.equal(await sendMail({ to: "a@b.test", subject: "Hi", html: "x" }), false)
    mock.restoreAll()
    mock.method(console, "error", () => {})
    mock.method(globalThis, "fetch", async () => {
      throw new Error("offline")
    })
    assert.equal(await sendMail({ to: "a@b.test", subject: "Hi", html: "x" }), false)
  })

  it("skips quietly (and says so) when not configured", async () => {
    delete process.env.MAILEROO_API_KEY
    const warn = mock.method(console, "warn", () => {})
    const calls = capture(new Response("{}"))
    assert.equal(await sendMail({ to: "a@b.test", subject: "Hi", html: "x" }), false)
    assert.equal(calls.length, 0)
    assert.equal(warn.mock.callCount(), 1)
  })
})

describe("assertMailConfigured (startup check)", () => {
  afterEach(() => {
    delete process.env.MAILEROO_API_KEY
    delete process.env.MAILEROO_FROM
  })

  it("passes when both settings exist", () => {
    process.env.MAILEROO_API_KEY = "key"
    process.env.MAILEROO_FROM = "Controller <hello@example.com>"
    assert.doesNotThrow(() => assertMailConfigured())
  })

  it("throws naming every missing setting", () => {
    assert.throws(() => assertMailConfigured(), /MAILEROO_API_KEY and MAILEROO_FROM must be set/)
    process.env.MAILEROO_API_KEY = "key"
    assert.throws(() => assertMailConfigured(), /MAILEROO_FROM must be set/)
  })

  it("treats blank values as missing", () => {
    process.env.MAILEROO_API_KEY = "  "
    process.env.MAILEROO_FROM = "hello@example.com"
    assert.throws(() => assertMailConfigured(), /MAILEROO_API_KEY must be set/)
  })
})
