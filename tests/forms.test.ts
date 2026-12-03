import * as assert from "remix/assert"
import { describe, it } from "remix/test"

import { LoginForm, PlanForm, ResetPasswordForm, SignupForm, parseSafe, restoredText } from "../app/lib/forms.ts"

const form = (entries: Record<string, string>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(entries)) data.set(name, value)
  return data
}

describe("SignupForm", () => {
  it("normalizes the email and accepts an 8+ character password", () => {
    const result = parseSafe(SignupForm, form({ email: "  Ada@Example.COM ", password: "correct horse" }))
    if (!result.success) throw new Error("expected success")
    assert.equal(result.value.email, "ada@example.com")
    assert.equal(result.value.password, "correct horse")
  })

  it("rejects a short password and never restores it", () => {
    const result = parseSafe(SignupForm, form({ email: "ada@example.com", password: "short" }))
    assert.equal(result.success, false)
    if (result.success) return
    assert.equal(restoredText(result, "email"), "ada@example.com")
    assert.equal(restoredText(result, "password"), "")
  })

  it("rejects an address without a domain, but keeps what was typed for the form", () => {
    const result = parseSafe(SignupForm, form({ email: "not-an-email", password: "correct horse" }))
    assert.equal(result.success, false)
    if (result.success) return
    assert.equal(restoredText(result, "email"), "not-an-email")
  })

  it("treats a blank field as missing", () => {
    assert.equal(parseSafe(SignupForm, form({ email: "", password: "" })).success, false)
  })
})

describe("LoginForm", () => {
  it("only insists on a non-blank email and password", () => {
    const result = parseSafe(LoginForm, form({ email: "someone", password: "x" }))
    if (!result.success) throw new Error("expected success")
    assert.equal(result.value.email, "someone")
  })

  it("rejects a whitespace-only email", () => {
    assert.equal(parseSafe(LoginForm, form({ email: "   ", password: "x" })).success, false)
  })

  it("carries an optional next value", () => {
    const result = parseSafe(LoginForm, form({ email: "a@b.co", password: "x", next: "/docs" }))
    if (!result.success) throw new Error("expected success")
    assert.equal(result.value.next, "/docs")
  })
})

describe("PlanForm", () => {
  it("accepts only the two plans", () => {
    assert.equal(parseSafe(PlanForm, form({ plan: "trial" })).success, true)
    assert.equal(parseSafe(PlanForm, form({ plan: "free" })).success, true)
    assert.equal(parseSafe(PlanForm, form({ plan: "enterprise" })).success, false)
    assert.equal(parseSafe(PlanForm, form({})).success, false)
  })
})

describe("ResetPasswordForm", () => {
  it("needs a token and an 8+ character password", () => {
    assert.equal(parseSafe(ResetPasswordForm, form({ token: "t", password: "longenough" })).success, true)
    assert.equal(parseSafe(ResetPasswordForm, form({ token: "", password: "longenough" })).success, false)
    assert.equal(parseSafe(ResetPasswordForm, form({ token: "t", password: "short" })).success, false)
  })
})
