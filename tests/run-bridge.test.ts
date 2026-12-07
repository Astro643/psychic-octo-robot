import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import {
  BRIDGE_TOOLS,
  bridgeEnsurePrefix,
  bridgeHost,
  bridgeToken,
  bridgeTokenOk,
} from "../app/lib/run-bridge.ts"

describe("run bridge", () => {
  it("accepts only the run's own token", () => {
    assert.equal(bridgeTokenOk("run-1", bridgeToken("run-1")), true)
    assert.equal(bridgeTokenOk("run-1", bridgeToken("run-2")), false)
    assert.equal(bridgeTokenOk("run-1", "bogus"), false)
  })

  it("exposes only read-only tools", () => {
    assert.equal(BRIDGE_TOOLS.has("discord_list_channels"), true)
    assert.equal(BRIDGE_TOOLS.has("discord_send_message"), false)
    assert.equal(BRIDGE_TOOLS.has("sandbox_exec"), false)
    assert.equal(BRIDGE_TOOLS.has("http_request"), false)
  })

  it("installs the helper only when a public URL exists", () => {
    const before = process.env.BETTER_AUTH_URL
    try {
      process.env.BETTER_AUTH_URL = ""
      assert.equal(bridgeEnsurePrefix("run-1"), "")
      process.env.BETTER_AUTH_URL = "https://controller.example.com/"
      const prefix = bridgeEnsurePrefix("run-1")
      assert.ok(prefix.includes("/api/internal/run-tool"))
      assert.ok(prefix.includes("controller-call"))
      assert.ok(prefix.includes(bridgeToken("run-1")))
      assert.equal(bridgeHost(), "controller.example.com")
    } finally {
      if (before === undefined) delete process.env.BETTER_AUTH_URL
      else process.env.BETTER_AUTH_URL = before
    }
  })
})
