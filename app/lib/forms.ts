import * as s from "remix/data-schema"
import { email, minLength } from "remix/data-schema/checks"
import * as fd from "remix/data-schema/experimental/form"

// Native form submissions, described once with remix/data-schema/experimental/form (an experimental export:
// the Remix docs say it may change in patch releases, so everything that touches it lives in this file).
//
// fd.text/fd.password turn a missing or empty entry into undefined, so the schema decides whether a blank is
// acceptable; here none is. Passwords are always left out of the restoration values on failure.

const normalizeEmail = (value: string) => value.trim().toLowerCase()

// Login accepts whatever the account was created with, so it only insists on a non-blank address.
const loginEmail = s.string().transform(normalizeEmail).pipe(minLength(1))
const signupEmail = s.string().transform(normalizeEmail).pipe(email())

export const LoginForm = fd.object({
  email: fd.text(loginEmail),
  password: fd.password(s.string()),
  next: fd.text(s.optional(s.string())),
})

export const SignupForm = fd.object({
  email: fd.text(signupEmail),
  password: fd.password(s.string().pipe(minLength(8))),
  next: fd.text(s.optional(s.string())),
})

export const ForgotForm = fd.object({
  email: fd.text(loginEmail),
})

export const ResetPasswordForm = fd.object({
  token: fd.text(s.string()),
  password: fd.password(s.string().pipe(minLength(8))),
})

export const PlanForm = fd.object({
  plan: fd.text(s.enum_(["trial", "free"])),
})

export { parseSafe } from "remix/data-schema/experimental/form"

/** A text value restored from a failed submission, for refilling the form. Empty when absent. */
export function restoredText(failure: { values: unknown }, name: string): string {
  const values = failure.values as Record<string, unknown> | null | undefined
  const value = values?.[name]
  return typeof value === "string" ? value : ""
}
