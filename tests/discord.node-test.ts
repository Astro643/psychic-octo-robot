import assert from "node:assert/strict"
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto"
import { afterEach, beforeEach, describe, it, mock } from "node:test"

import {
  announceLink,
  fetchBotGuild,
  formatCode,
  handleDiscordInteraction,
  inviteUrl,
  makeCode,
  normalizeCode,
  registerDiscordCommands,
  verifyDiscordSignature,
  type LinkCodeStore,
} from "../app/lib/discord.ts"

const GUILD = "123456789012345678"
const { publicKey, privateKey } = generateKeyPairSync("ed25519")
const publicKeyHex = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex")
const now = () => String(Math.floor(Date.now() / 1000))
const signed = (body: string, timestamp = now(), key: KeyObject = privateKey) => ({
  "x-signature-ed25519": sign(null, Buffer.from(timestamp + body), key).toString("hex"),
  "x-signature-timestamp": timestamp,
})
const post = (body: string, headers: Record<string, string> = signed(body)) =>
  new Request("https://app.test/api/discord/interactions", { method: "POST", headers, body })

const linkCommand = (permissions: string, withGuild = true) =>
  JSON.stringify({
    type: 2,
    ...(withGuild ? { guild_id: GUILD } : {}),
    data: { name: "link" },
    member: { permissions, user: { id: "999" } },
  })

function memoryStore() {
  const inserted: { code: string; guildId: string; discordUserId: string; ttl: number }[] = []
  const deleted: string[] = []
  const store: LinkCodeStore = {
    async deleteLinkCodesFor(guildId, discordUserId) {
      deleted.push(`${guildId}:${discordUserId}`)
    },
    async insertLinkCode(code, guildId, discordUserId, ttl) {
      inserted.push({ code, guildId, discordUserId, ttl })
      return true
    },
  }
  return { store, inserted, deleted }
}

describe("signature check", () => {
  it("accepts a correctly signed request", () => {
    const body = '{"type":1}'
    const h = signed(body)
    assert.equal(verifyDiscordSignature(publicKeyHex, h["x-signature-ed25519"], h["x-signature-timestamp"], body), true)
  })

  it("rejects a tampered body", () => {
    const h = signed('{"type":1}')
    assert.equal(verifyDiscordSignature(publicKeyHex, h["x-signature-ed25519"], h["x-signature-timestamp"], '{"type":2}'), false)
  })

  it("rejects a signature from a different key", () => {
    const other = generateKeyPairSync("ed25519").privateKey
    const h = signed("{}", now(), other)
    assert.equal(verifyDiscordSignature(publicKeyHex, h["x-signature-ed25519"], h["x-signature-timestamp"], "{}"), false)
  })

  it("rejects a stale (replayed) timestamp even with a valid signature", () => {
    const old = String(Math.floor(Date.now() / 1000) - 3600)
    const h = signed("{}", old)
    assert.equal(verifyDiscordSignature(publicKeyHex, h["x-signature-ed25519"], old, "{}"), false)
  })

  it("rejects garbage instead of throwing", () => {
    assert.equal(verifyDiscordSignature("zz", "nothex", "abc", "{}"), false)
    assert.equal(verifyDiscordSignature(publicKeyHex, "", "", ""), false)
  })
})

describe("link codes", () => {
  it("normalizes however a person types it", () => {
    for (const raw of ["dgf-gfj", " DGFGFJ ", "DGF GFJ", "dgf_gfj"]) assert.equal(normalizeCode(raw), "DGFGFJ", raw)
  })

  it("refuses anything that is not a code", () => {
    for (const raw of ["ABC-DEF", "DGF", "DGF-GFJ-X", "12-3456", "", null, undefined, 123, {}]) {
      assert.equal(normalizeCode(raw), null, String(raw))
    }
  })

  it("makes codes from the unambiguous alphabet, formatted XXX-XXX", () => {
    for (let i = 0; i < 200; i++) {
      const code = makeCode()
      assert.match(code, /^[BCDFGHJKLMNPQRSTVWXZ]{6}$/)
      assert.equal(normalizeCode(formatCode(code)), code)
    }
    assert.match(formatCode("DGFGFJ"), /^DGF-GFJ$/)
  })

  it("does not repeat itself", () => {
    assert.ok(new Set(Array.from({ length: 500 }, makeCode)).size > 495)
  })
})

describe("the /link command", () => {
  beforeEach(() => {
    process.env.DISCORD_APP_PUBLIC_KEY = publicKeyHex
  })
  afterEach(() => {
    delete process.env.DISCORD_APP_PUBLIC_KEY
  })

  const json = async (res: Response) => (await res.json()) as { type: number; data?: { content: string; flags: number } }

  it("answers Discord's PING", async () => {
    const { store } = memoryStore()
    assert.deepEqual(await json(await handleDiscordInteraction(post('{"type":1}'), store)), { type: 1 })
  })

  it("gives someone with Manage Server a private code and stores it for 10 minutes", async () => {
    const { store, inserted, deleted } = memoryStore()
    const out = await json(await handleDiscordInteraction(post(linkCommand("32")), store))
    assert.equal(out.data?.flags, 64, "reply must be ephemeral")
    assert.match(out.data!.content, /\*\*[BCDFGHJKLMNPQRSTVWXZ]{3}-[BCDFGHJKLMNPQRSTVWXZ]{3}\*\*/)
    assert.equal(inserted.length, 1)
    assert.deepEqual([inserted[0].guildId, inserted[0].discordUserId, inserted[0].ttl], [GUILD, "999", 10])
    assert.deepEqual(deleted, [`${GUILD}:999`], "an earlier code from the same person is dropped")
  })

  it("accepts Administrator as well", async () => {
    const { store, inserted } = memoryStore()
    await handleDiscordInteraction(post(linkCommand("8")), store)
    assert.equal(inserted.length, 1)
  })

  it("refuses an ordinary member and stores nothing", async () => {
    const { store, inserted } = memoryStore()
    const out = await json(await handleDiscordInteraction(post(linkCommand("2048")), store))
    assert.match(out.data!.content, /Manage Server/)
    assert.equal(inserted.length, 0)
  })

  it("refuses missing or malformed permissions", async () => {
    const { store, inserted } = memoryStore()
    for (const p of ["", "abc", "-1", "1e3", "0x20", "99999999999999999999999"]) await handleDiscordInteraction(post(linkCommand(p)), store)
    assert.equal(inserted.length, 0)
  })

  it("needs a server (not a DM)", async () => {
    const { store, inserted } = memoryStore()
    const out = await json(await handleDiscordInteraction(post(linkCommand("8", false)), store))
    assert.match(out.data!.content, /inside the server/)
    assert.equal(inserted.length, 0)
  })

  it("rejects a bad signature with 401 and stores nothing", async () => {
    const { store, inserted } = memoryStore()
    const body = linkCommand("8")
    const res = await handleDiscordInteraction(post(body, { ...signed(body), "x-signature-ed25519": "00".repeat(64) }), store)
    assert.equal(res.status, 401)
    assert.equal(inserted.length, 0)
  })

  it("rejects a request with no signature headers", async () => {
    const { store } = memoryStore()
    assert.equal((await handleDiscordInteraction(post("{}", {}), store)).status, 401)
  })

  it("rejects an oversize body with 413 before doing any work", async () => {
    const { store } = memoryStore()
    const res = await handleDiscordInteraction(post("a".repeat(70_000), signed("a".repeat(70_000))), store)
    assert.equal(res.status, 413)
  })

  it("answers 503 when no public key is configured", async () => {
    delete process.env.DISCORD_APP_PUBLIC_KEY
    const { store } = memoryStore()
    assert.equal((await handleDiscordInteraction(post('{"type":1}'), store)).status, 503)
  })

  it("keeps working (with a friendly error) if the database fails", async () => {
    const failing: LinkCodeStore = {
      async deleteLinkCodesFor() {
        throw new Error("db down")
      },
      async insertLinkCode() {
        return false
      },
    }
    mock.method(console, "error", () => {})
    const out = await json(await handleDiscordInteraction(post(linkCommand("8")), failing))
    assert.match(out.data!.content, /Something went wrong/)
    mock.restoreAll()
  })

  it("retries on a code collision, then gives up politely", async () => {
    let calls = 0
    const colliding: LinkCodeStore = {
      async deleteLinkCodesFor() {},
      async insertLinkCode() {
        calls++
        return false
      },
    }
    const out = await json(await handleDiscordInteraction(post(linkCommand("8")), colliding))
    assert.equal(calls, 5)
    assert.match(out.data!.content, /Something went wrong/)
  })

  it("answers unknown commands without side effects", async () => {
    const { store, inserted } = memoryStore()
    const body = JSON.stringify({ type: 2, guild_id: GUILD, data: { name: "nuke" }, member: { permissions: "8", user: { id: "1" } } })
    const out = await json(await handleDiscordInteraction(post(body), store))
    assert.match(out.data!.content, /Unknown command/)
    assert.equal(inserted.length, 0)
  })
})

describe("bot invite link", () => {
  afterEach(() => {
    delete process.env.DISCORD_APP_ID
  })

  it("is absent until an application ID is configured, and ignores junk", () => {
    assert.equal(inviteUrl(), null)
    process.env.DISCORD_APP_ID = "not-a-number"
    assert.equal(inviteUrl(), null)
  })

  it("asks for what the tools need and never for Administrator", () => {
    process.env.DISCORD_APP_ID = "123456789012345678"
    const url = new URL(inviteUrl()!)
    assert.equal(url.searchParams.get("client_id"), "123456789012345678")
    assert.match(url.searchParams.get("scope")!, /bot/)
    assert.match(url.searchParams.get("scope")!, /applications\.commands/)
    const permissions = BigInt(url.searchParams.get("permissions")!)
    assert.equal(permissions & 8n, 0n, "Administrator must not be requested")
    for (const bit of [1n << 1n, 1n << 2n, 1n << 4n, 1n << 28n]) assert.notEqual(permissions & bit, 0n)
  })
})

describe("talking to Discord", () => {
  beforeEach(() => {
    process.env.DISCORD_TOKEN = "bot-token"
    process.env.DISCORD_APP_ID = "123456789012345678"
  })
  afterEach(() => {
    mock.restoreAll()
    delete process.env.DISCORD_TOKEN
    delete process.env.DISCORD_APP_ID
  })

  const stubFetch = (respond: (url: string, init?: RequestInit) => Response | Promise<Response>) => {
    const calls: { url: string; init?: RequestInit }[] = []
    mock.method(globalThis, "fetch", async (url: string | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init })
      return respond(String(url), init)
    })
    return calls
  }

  it("fetchBotGuild returns the name and system channel when the bot is in the server", async () => {
    const calls = stubFetch(() => Response.json({ name: "My Server", system_channel_id: "555555555555555555" }))
    assert.deepEqual(await fetchBotGuild(GUILD), { ok: true, name: "My Server", systemChannelId: "555555555555555555" })
    assert.match(calls[0].url, new RegExp(`/guilds/${GUILD}$`))
    assert.equal((calls[0].init?.headers as Record<string, string>).Authorization, "Bot bot-token")
  })

  it("fetchBotGuild says so when the bot has been removed", async () => {
    stubFetch(() => new Response("{}", { status: 404 }))
    const out = await fetchBotGuild(GUILD)
    assert.equal(out.ok, false)
    assert.match((out as { detail: string }).detail, /isn't in that server/)
  })

  it("fetchBotGuild survives network errors and a missing token", async () => {
    stubFetch(() => {
      throw new Error("offline")
    })
    assert.equal((await fetchBotGuild(GUILD)).ok, false)
    delete process.env.DISCORD_TOKEN
    assert.equal((await fetchBotGuild(GUILD)).ok, false)
  })

  it("announceLink posts a notice that cannot ping anyone", async () => {
    const calls = stubFetch(() => new Response("{}"))
    await announceLink("555555555555555555")
    assert.equal(calls.length, 1)
    assert.match(calls[0].url, /\/channels\/555555555555555555\/messages$/)
    const body = JSON.parse(String(calls[0].init?.body))
    assert.deepEqual(body.allowed_mentions, { parse: [] })
    assert.match(body.content, /linked to a Controller account/)
  })

  it("announceLink does nothing without a valid channel", async () => {
    const calls = stubFetch(() => new Response("{}"))
    await announceLink(null)
    await announceLink("../../evil")
    assert.equal(calls.length, 0)
  })

  it("registers /link for people with Manage Server only, and not in DMs", async () => {
    const calls = stubFetch(() => new Response("[]"))
    await registerDiscordCommands()
    assert.equal(calls[0].init?.method, "PUT")
    assert.match(calls[0].url, /\/applications\/123456789012345678\/commands$/)
    const [command] = JSON.parse(String(calls[0].init?.body))
    assert.equal(command.name, "link")
    assert.equal(command.default_member_permissions, "32")
    assert.equal(command.dm_permission, false)
  })
})
