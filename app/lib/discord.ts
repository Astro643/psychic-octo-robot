import { createPublicKey, randomInt, verify } from "node:crypto"

import { readLimitedText } from "./net.ts"

// Server linking without Discord OAuth: the bot's /link command (run by someone with Manage Server in the
// server) answers privately with a short code; the person types that code into the Console, which links the
// server to their account. Discord signs every interaction, so the permission check below can be trusted.

const API = "https://discord.com/api/v10"

// Vowels are left out so codes never spell words and look alike less (no 0/O or 1/I either).
const CODE_ALPHABET = "BCDFGHJKLMNPQRSTVWXZ"
const CODE_LENGTH = 6
export const CODE_TTL_MINUTES = 10

export function makeCode() {
  let out = ""
  for (let i = 0; i < CODE_LENGTH; i++) out += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
  return out
}

// "dgf-gfj", " DGFGFJ " and "DGF GFJ" all become "DGFGFJ". Anything else is not a code.
export function normalizeCode(raw: unknown) {
  if (typeof raw !== "string") return null
  const code = raw.toUpperCase().replace(/[^A-Z]/g, "")
  return new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`).test(code) ? code : null
}

export const formatCode = (code: string) => `${code.slice(0, 3)}-${code.slice(3)}`

// What the bot asks for when it is added. No Administrator: only what the tools need.
const BOT_PERMISSIONS =
  (1n << 1n) | // Kick Members
  (1n << 2n) | // Ban Members
  (1n << 4n) | // Manage Channels
  (1n << 10n) | // View Channels
  (1n << 11n) | // Send Messages
  (1n << 16n) | // Read Message History
  (1n << 28n) // Manage Roles

export function inviteUrl() {
  const id = process.env.DISCORD_APP_ID
  if (!id || !/^\d{15,25}$/.test(id)) return null
  return `https://discord.com/oauth2/authorize?client_id=${id}&scope=bot%20applications.commands&permissions=${BOT_PERMISSIONS}`
}

export function discordConfigured() {
  return Boolean(process.env.DISCORD_TOKEN && process.env.DISCORD_APP_ID && process.env.DISCORD_APP_PUBLIC_KEY)
}

// Discord signs each interaction with Ed25519. The public key from the Developer Portal is raw hex, so it is
// wrapped in the fixed SPKI header Node expects.
const SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex")

export function verifyDiscordSignature(publicKeyHex: string, signatureHex: string, timestamp: string, body: string) {
  try {
    const seconds = Number(timestamp)
    if (!Number.isFinite(seconds) || Math.abs(Date.now() / 1000 - seconds) > 300) return false
    const key = createPublicKey({
      key: Buffer.concat([SPKI_PREFIX, Buffer.from(publicKeyHex, "hex")]),
      format: "der",
      type: "spki",
    })
    return verify(null, Buffer.from(timestamp + body), key, Buffer.from(signatureHex, "hex"))
  } catch {
    return false
  }
}

const MANAGE_GUILD = 0x20n
const ADMINISTRATOR = 0x8n

interface Interaction {
  type?: number
  guild_id?: string
  data?: { name?: string }
  member?: { permissions?: string; user?: { id?: string } }
}

const reply = (content: string) => Response.json({ type: 4, data: { content, flags: 64 } })

// What the /link command needs from the database (passed in, so this file stays free of it).
export interface LinkCodeStore {
  deleteLinkCodesFor(guildId: string, discordUserId: string): Promise<void>
  insertLinkCode(code: string, guildId: string, discordUserId: string, ttlMinutes: number): Promise<boolean>
}

// POST /api/discord/interactions
export async function handleDiscordInteraction(request: Request, store: LinkCodeStore): Promise<Response> {
  const publicKey = process.env.DISCORD_APP_PUBLIC_KEY
  if (!publicKey) return new Response("Discord is not configured", { status: 503 })

  const body = await readLimitedText(request, 64 * 1024)
  if (body === null) return new Response("payload too large", { status: 413 })
  const signature = request.headers.get("x-signature-ed25519")
  const timestamp = request.headers.get("x-signature-timestamp")
  if (!signature || !timestamp || !verifyDiscordSignature(publicKey, signature, timestamp, body)) {
    return new Response("invalid request signature", { status: 401 })
  }

  let interaction: Interaction
  try {
    interaction = JSON.parse(body) as Interaction
  } catch {
    return new Response("bad request", { status: 400 })
  }

  if (interaction.type === 1) return Response.json({ type: 1 }) // PING

  if (interaction.type === 2 && interaction.data?.name === "link") {
    const guildId = interaction.guild_id
    const discordUserId = interaction.member?.user?.id
    if (!guildId || !discordUserId) return reply("Run /link inside the server you want to connect.")

    // Discord sends permissions as a decimal string. Anything else (empty, negative, non-numeric) counts as none,
    // since BigInt("-1") would otherwise read as "every permission".
    const rawPermissions = interaction.member?.permissions ?? "0"
    const permissions = /^\d{1,20}$/.test(rawPermissions) ? BigInt(rawPermissions) : 0n
    if ((permissions & (MANAGE_GUILD | ADMINISTRATOR)) === 0n) {
      return reply("You need the **Manage Server** permission to connect this server.")
    }

    try {
      await store.deleteLinkCodesFor(guildId, discordUserId)
      for (let attempt = 0; attempt < 5; attempt++) {
        const code = makeCode()
        if (await store.insertLinkCode(code, guildId, discordUserId, CODE_TTL_MINUTES)) {
          return reply(
            `Your link code is **${formatCode(code)}**\n` +
              `Enter it in the Controller Console under **Cowork** within ${CODE_TTL_MINUTES} minutes. ` +
              `Whoever has this code can connect this server to their account, so keep it to yourself.`,
          )
        }
      }
    } catch (error) {
      console.error("[discord] /link failed:", error)
    }
    return reply("Something went wrong. Please run /link again in a moment.")
  }

  return reply("Unknown command.")
}

// Registers /link (visible to people with Manage Server by default). Safe to run on every boot.
export async function registerDiscordCommands() {
  const token = process.env.DISCORD_TOKEN
  const appId = process.env.DISCORD_APP_ID
  if (!token || !appId) return
  const res = await fetch(`${API}/applications/${appId}/commands`, {
    method: "PUT",
    headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify([
      {
        name: "link",
        description: "Get a code to connect this server to Controller",
        type: 1,
        dm_permission: false,
        default_member_permissions: String(MANAGE_GUILD),
      },
    ]),
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) console.error(`[discord] command registration failed (${res.status}): ${(await res.text()).slice(0, 300)}`)
}

// The bot can only read a guild it is a member of, so this doubles as "is the bot in the server?".
export async function fetchBotGuild(
  guildId: string,
): Promise<{ ok: true; name: string; systemChannelId: string | null } | { ok: false; detail: string }> {
  const token = process.env.DISCORD_TOKEN
  if (!token) return { ok: false, detail: "Discord is not configured on this server." }
  try {
    const res = await fetch(`${API}/guilds/${guildId}`, {
      headers: { Authorization: `Bot ${token}` },
      signal: AbortSignal.timeout(8_000),
    })
    if (res.status === 403 || res.status === 404) {
      return { ok: false, detail: "The bot isn't in that server any more. Add it again, then run /link for a new code." }
    }
    if (!res.ok) return { ok: false, detail: "Discord didn't answer. Please try again." }
    const guild = (await res.json()) as { name?: unknown; system_channel_id?: unknown }
    return {
      ok: true,
      name: typeof guild.name === "string" && guild.name ? guild.name : "Discord server",
      systemChannelId: typeof guild.system_channel_id === "string" ? guild.system_channel_id : null,
    }
  } catch {
    return { ok: false, detail: "Couldn't reach Discord. Please try again." }
  }
}

// Linking (or moving) a server is announced where its members can see it, so a takeover is never silent.
// Best effort: servers without a system channel, or where the bot can't post, are simply skipped.
export async function announceLink(channelId: string | null) {
  const token = process.env.DISCORD_TOKEN
  if (!token || !channelId || !/^\d{15,25}$/.test(channelId)) return
  try {
    await fetch(`${API}/channels/${channelId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bot ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        content:
          "This server is now linked to a Controller account. If that wasn't expected, ask a server admin to remove the bot.",
        allowed_mentions: { parse: [] },
      }),
      signal: AbortSignal.timeout(8_000),
    })
  } catch {}
}
