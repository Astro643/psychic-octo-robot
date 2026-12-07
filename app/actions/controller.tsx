import type { RemixNode } from "remix/component"
import { createController } from "remix/router"
import { redirect } from "remix/response/redirect"

import { assets } from "../assets.ts"
import {
  countRunsFor,
  deleteDiscordConnection,
  deleteLinkCodesFor,
  discordLinkFor,
  exportPersonalData,
  insertLinkCode,
  isOnboarded,
  markOnboarded,
  recordSignupIp,
  setUserPlan,
  signupIpAllowed,
} from "../lib/db.ts"
import { deleteAccount, deleteRunHistory } from "../lib/account-data.ts"
import { fetchGuildEntities } from "../lib/fastlane.ts"
import { discordConfigured, inviteUrl } from "../lib/discord.ts"
import { SettingsPage, meta as settingsMeta } from "../pages/settings.tsx"
import { WelcomePage, meta as welcomeMeta } from "../pages/welcome.tsx"
import { mailConfigured } from "../lib/mail.ts"
import { auth, sendVerificationForUser } from "../lib/auth.ts"
import { canClaimTrial, effectivePlan, planKind } from "../lib/tier.ts"
import { routes } from "../routes.ts"
import { CONSOLE_PATH } from "../ui/paths.ts"
import { AboutPage, meta as aboutMeta } from "../pages/about.tsx"
import { AnnouncementsPage, meta as announcementsMeta } from "../pages/announcements.tsx"
import { DocsPage, meta as docsMeta } from "../pages/docs.tsx"
import { ForgotPage, meta as forgotMeta } from "../pages/forgot.tsx"
import { HomePage, meta as homeMeta } from "../pages/home.tsx"
import { LoginPage, meta as loginMeta } from "../pages/login.tsx"
import { NotFoundPage, meta as notFoundMeta } from "../pages/not-found.tsx"
import { PlanPage, meta as planMeta } from "../pages/plan.tsx"
import { PrivacyPage, meta as privacyMeta } from "../pages/privacy.tsx"
import { ResetPasswordPage, meta as resetPasswordMeta } from "../pages/reset-password.tsx"
import { SignupPage, meta as signupMeta } from "../pages/signup.tsx"
import { TermsPage, meta as termsMeta } from "../pages/terms.tsx"
import { VerifyPage, meta as verifyMeta } from "../pages/verify.tsx"
import { Document } from "./document.tsx"
import { handleDiscordInteraction } from "../lib/discord.ts"
import { ForgotForm, LoginForm, PlanForm, ResetPasswordForm, SignupForm, parseSafe, restoredText } from "../lib/forms.ts"
import { StatusCard } from "../ui/status-card.tsx"
import { clientIp, safeNextPath, windowLimiter } from "../lib/net.ts"
import * as serverActions from "./server.tsx"

interface SessionUser {
  id: string
  email?: string
  emailVerified?: boolean
  plan?: string | null
  trialUsed?: boolean | null
  trialEndsAt?: string | Date | null
}

// Email verification is only enforced when mail is actually configured —
// otherwise users could never receive the link and would be locked out.
function verificationRequired() {
  return mailConfigured()
}

// Where a signed-in user belongs: plan first, then email verification.
function postAuthPath(user: SessionUser, fallback = CONSOLE_PATH) {
  if (!effectivePlan(user)) return "/plan"
  if (verificationRequired() && !user.emailVerified) return "/verify"
  return fallback
}

async function requireUser(request: Request): Promise<SessionUser | null> {
  try {
    const session = await auth.api.getSession({ headers: request.headers })
    return (session?.user as SessionUser | undefined) ?? null
  } catch {
    return null
  }
}

function getSetCookies(headers: Headers): string[] {
  const h = headers as Headers & { getSetCookie?: () => string[] }
  if (typeof h.getSetCookie === "function") return h.getSetCookie()
  const single = headers.get("set-cookie")
  return single ? [single] : []
}

function authRedirect(path: string, headers?: Headers) {
  const res = redirect(path, 303)
  if (headers) {
    for (const cookie of getSetCookies(headers)) res.headers.append("set-cookie", cookie)
  }
  return res
}

function authError(error: unknown, fallback: string) {
  const body = (error as { body?: { message?: string } })?.body
  return body?.message || fallback
}

const safeNext = (raw: unknown) => safeNextPath(raw)

// The login and signup forms only carry a ?next= value when it isn't the default landing page.
const nextParam = (next: string) => (next === CONSOLE_PATH ? undefined : next)

// The form posts below call Better Auth directly, which skips the rate limiter on its own HTTP routes, so the
// throttling is done here. All of it is per process (run a single instance) and fails closed to a slower response,
// never to a different answer, so none of it can be used to find out which emails have accounts.
const LOGIN_WINDOW_MS = 10 * 60_000
const failedLoginsByIp = windowLimiter(LOGIN_WINDOW_MS)
const failedLoginsByEmail = windowLimiter(LOGIN_WINDOW_MS)
const LOGIN_IP_LIMIT = 30
const LOGIN_EMAIL_LIMIT = 8
const resetByIp = windowLimiter(60 * 60_000)
const resetByEmail = windowLimiter(60 * 60_000)
const RESET_IP_LIMIT = 5
const RESET_EMAIL_LIMIT = 3
const verifyMailByUser = windowLimiter(10 * 60_000)
const VERIFY_MAIL_LIMIT = 3
const changeEmailByUser = windowLimiter(10 * 60_000)
const CHANGE_EMAIL_LIMIT = 3

// Counts the attempt and says whether it may go ahead.
function allowOnce(limiter: ReturnType<typeof windowLimiter>, key: string, limit: number) {
  if (limiter.count(key) >= limit) return false
  limiter.hit(key)
  return true
}

// Re-checking the password stops a borrowed or left-open session from changing the account, and it
// shares the login throttle so these forms can't be used to guess passwords.
async function checkAccountPassword(user: SessionUser, password: string): Promise<"ok" | "wrong" | "limited"> {
  const email = (user.email ?? "").toLowerCase()
  if (failedLoginsByEmail.count(email) >= LOGIN_EMAIL_LIMIT) return "limited"
  try {
    await auth.api.signInEmail({ body: { email, password } })
  } catch {
    failedLoginsByEmail.hit(email)
    return "wrong"
  }
  failedLoginsByEmail.reset(email)
  return "ok"
}


// Flash messages travel as short codes in the URL (?n=linked), never as text, so a crafted link can't put its own
// words on the page.
const NOTICES: Record<string, string> = {
  linked: "Server connected. Controller will only act on that server.",
  unlinked: "Server disconnected.",
  "history-deleted": "Your run history was deleted.",
  "email-sent": "Check the new address for a verification link — the change applies once it's clicked.",
}
const noticeFor = (url: URL) => NOTICES[url.searchParams.get("n") ?? ""]

const exportLimiter = windowLimiter(10 * 60_000)

function accountPlan(user: SessionUser): "trial" | "free" {
  return planKind(user) === "trial" ? "trial" : "free"
}

type PageContext = { request: Request; render: (node: RemixNode, init?: ResponseInit) => Response }

async function renderWelcome(
  context: PageContext,
  user: SessionUser,
  extra: { notice?: string; error?: string; status?: number } = {},
) {
  const url = new URL(context.request.url)
  const link = await discordLinkFor(user.id).catch(() => null)
  return context.render(
    <Document meta={welcomeMeta}>
      <WelcomePage
        email={user.email ?? ""}
        guildName={link ? (link.guild_name ?? "your server") : null}
        discordConfigured={discordConfigured()}
        inviteUrl={discordConfigured() ? inviteUrl() : null}
        onboarded={await isOnboarded(user.id)}
        notice={extra.notice ?? noticeFor(url)}
        error={extra.error}
      />
    </Document>,
    extra.status ? { status: extra.status } : undefined,
  )
}

async function renderSettings(
  context: PageContext,
  user: SessionUser,
  extra: { error?: string; status?: number } = {},
) {
  const url = new URL(context.request.url)
  const link = await discordLinkFor(user.id).catch(() => null)
  let notice = noticeFor(url)
  const count = Number(url.searchParams.get("c"))
  if (url.searchParams.get("n") === "history-deleted" && Number.isInteger(count) && count >= 0 && count < 1e7) {
    notice = `Deleted ${count} run${count === 1 ? "" : "s"}.`
  }
  return context.render(
    <Document meta={settingsMeta}>
      <SettingsPage
        email={user.email ?? ""}
        plan={accountPlan(user)}
        guildName={link ? (link.guild_name ?? "your server") : null}
        runCount={await countRunsFor(user.id).catch(() => 0)}
        notice={notice}
        error={extra.error}
      />
    </Document>,
    extra.status ? { status: extra.status } : undefined,
  )
}

// Signed-in, with a plan chosen, for the account pages. Email verification is not required to read or delete your
// own data.
async function accountUser(request: Request, path: string): Promise<SessionUser | Response> {
  const user = await requireUser(request)
  if (!user) return redirect(`/login?next=${path}`, 303)
  if (!effectivePlan(user)) return redirect("/plan", 303)
  return user
}

export default createController(routes, {
  actions: {
    async assets(context) {
      return (await assets.fetch(context.request)) ?? new Response("Not Found", { status: 404 })
    },
    async agentPreview(context) {
      return serverActions.agentPreview(context)
    },
    async agentExecute(context) {
      return serverActions.agentExecute(context)
    },
    async agentStatus(context) {
      return serverActions.getStatus(context)
    },
    async agentCancel(context) {
      return serverActions.cancelRun(context)
    },
    async agentApprove(context) {
      return serverActions.approveRun(context)
    },
    async consoleChat(context) {
      return serverActions.consoleChat(context)
    },
    async schedulesList(context) {
      return serverActions.schedulesList(context)
    },
    async schedulesDelete(context) {
      return serverActions.schedulesDelete(context)
    },
    async runBridge(context) {
      return serverActions.runBridgeTool(context)
    },
    async discordStatus(context) {
      return serverActions.discordStatus(context)
    },
    async discordLink(context) {
      return serverActions.discordLink(context)
    },
    async discordUnlink(context) {
      return serverActions.discordUnlink(context)
    },
    async discordInteractions(context) {
      return handleDiscordInteraction(context.request, { deleteLinkCodesFor, insertLinkCode })
    },
    async healthz() {
      // Liveness only: Render calls this often and each database query is billed, so it must not touch Postgres.
      return new Response("ok", { headers: { "cache-control": "no-store" } })
    },
    async publicStatus() {
      return serverActions.publicStatus()
    },
    // Fragments for <Frame>: no Document shell, just the region the frame swaps in.
    async framesStatus(context) {
      return context.render(<StatusCard status={await serverActions.systemStatus()} />)
    },
    async loginView(context) {
      const user = await requireUser(context.request)
      if (user) return redirect(postAuthPath(user), 303)
      const next = safeNext(new URL(context.request.url).searchParams.get("next"))
      return context.render(
        <Document meta={loginMeta}>
          <LoginPage next={nextParam(next)} />
        </Document>,
      )
    },
    async loginSubmit(context) {
      const form = await context.request.formData()
      const parsed = parseSafe(LoginForm, form)
      const next = safeNext(form.get("next"))
      if (!parsed.success) {
        return context.render(
          <Document meta={loginMeta}>
            <LoginPage error={"Enter your email and password."} email={restoredText(parsed, "email")} next={nextParam(next)} />
          </Document>,
          { status: 400 },
        )
      }
      const { email, password } = parsed.value
      const ip = clientIp(context.request)
      if (failedLoginsByIp.count(ip) >= LOGIN_IP_LIMIT || failedLoginsByEmail.count(email) >= LOGIN_EMAIL_LIMIT) {
        return context.render(
          <Document meta={loginMeta}>
            <LoginPage error={"Too many failed attempts. Wait a few minutes and try again."} email={email} next={nextParam(next)} />
          </Document>,
          { status: 429 },
        )
      }
      try {
        const result = await auth.api.signInEmail({
          body: { email, password },
          headers: context.request.headers,
          returnHeaders: true,
        })
        const u = result.response.user as SessionUser
        failedLoginsByEmail.reset(email)
        return authRedirect(next === CONSOLE_PATH ? postAuthPath(u) : next, result.headers)
      } catch (error) {
        failedLoginsByIp.hit(ip)
        failedLoginsByEmail.hit(email)
        console.error("[auth] login failed:", error)
        return context.render(
          <Document meta={loginMeta}>
            <LoginPage error={authError(error, "Invalid email or password.")} email={email} next={nextParam(next)} />
          </Document>,
          { status: 401 },
        )
      }
    },
    async signupView(context) {
      const user = await requireUser(context.request)
      if (user) return redirect(postAuthPath(user), 303)
      const next = safeNext(new URL(context.request.url).searchParams.get("next"))
      return context.render(
        <Document meta={signupMeta}>
          <SignupPage next={nextParam(next)} />
        </Document>,
      )
    },
    async signupSubmit(context) {
      const form = await context.request.formData()
      const parsed = parseSafe(SignupForm, form)
      const next = safeNext(form.get("next"))
      if (!parsed.success) {
        return context.render(
          <Document meta={signupMeta}>
            <SignupPage error={"Enter a valid email and an 8+ character password."} email={restoredText(parsed, "email")} next={nextParam(next)} />
          </Document>,
          { status: 400 },
        )
      }
      const { email, password } = parsed.value
      const ip = clientIp(context.request)
      try {
        if (!(await signupIpAllowed(ip))) {
          return context.render(
            <Document meta={signupMeta}>
              <SignupPage error={"Too many accounts were created from this network. Try again later."} next={nextParam(next)} />
            </Document>,
            { status: 429 },
          )
        }
      } catch (error) {
        // If the limiter table is unavailable, don't block signups — log and continue.
        console.error("[auth] signup ip check failed:", error)
      }
      try {
        const result = await auth.api.signUpEmail({
          body: { name: email.split("@")[0], email, password },
          headers: context.request.headers,
          returnHeaders: true,
        })
        try {
          await recordSignupIp(ip)
        } catch (error) {
          console.error("[auth] signup ip record failed:", error)
        }
        // Carry the session cookie forward; plan selection (and the
        // verification email) happens next.
        const res = redirect("/plan", 303)
        for (const cookie of getSetCookies(result.headers)) res.headers.append("set-cookie", cookie)
        return res
      } catch (error) {
        console.error("[auth] signup failed:", error)
        return context.render(
          <Document meta={signupMeta}>
            <SignupPage error={"Could not create that account. If you already have one, log in instead."} next={nextParam(next)} />
          </Document>,
          { status: 400 },
        )
      }
    },
    async planView(context) {
      const user = await requireUser(context.request)
      if (!user) return redirect("/login", 303)
      return context.render(
        <Document meta={planMeta}>
          <PlanPage
            trialUsed={canClaimTrial(user) === false}
            currentPlan={effectivePlan(user)}
          />
        </Document>,
      )
    },
    async planSubmit(context) {
      const user = await requireUser(context.request)
      if (!user) return redirect("/login", 303)
      const parsed = parseSafe(PlanForm, await context.request.formData())
      const current = effectivePlan(user)
      const renderError = (error: string, status = 400) =>
        context.render(
          <Document meta={planMeta}>
            <PlanPage error={error} trialUsed={canClaimTrial(user) === false} currentPlan={current} />
          </Document>,
          { status },
        )
      if (!parsed.success) {
        return renderError("That plan is not available yet.")
      }
      const plan = parsed.value.plan
      if (plan === "trial" && !canClaimTrial(user)) {
        return renderError("Your trial has already been used — the Free plan is still available.")
      }
      if (current === plan) {
        return redirect(CONSOLE_PATH, 303)
      }
      try {
        const ok = await setUserPlan(user.id, plan)
        if (!ok) {
          return renderError("Your trial has already been used — the Free plan is still available.")
        }
      } catch (error) {
        console.error("[auth] plan update failed:", error)
        return renderError("Could not save your plan. Please try again.", 500)
      }
      // First plan choice triggers the verification email (when mail is set up).
      if (verificationRequired() && !user.emailVerified && user.email) {
        await sendVerificationForUser(user.email, CONSOLE_PATH)
        return context.render(
          <Document meta={verifyMeta}>
            <VerifyPage email={user.email} sent />
          </Document>,
        )
      }
      return redirect(CONSOLE_PATH, 303)
    },
    async verifyView(context) {
      const user = await requireUser(context.request)
      if (!user) return redirect("/login", 303)
      if (!verificationRequired() || user.emailVerified) return redirect(postAuthPath(user), 303)
      return context.render(
        <Document meta={verifyMeta}>
          <VerifyPage email={user.email} />
        </Document>,
      )
    },
    async verifySubmit(context) {
      const user = await requireUser(context.request)
      if (!user) return redirect("/login", 303)
      if (user.email && !user.emailVerified && allowOnce(verifyMailByUser, user.id, VERIFY_MAIL_LIMIT)) {
        await sendVerificationForUser(user.email, CONSOLE_PATH)
      }
      return context.render(
        <Document meta={verifyMeta}>
          <VerifyPage email={user.email} sent />
        </Document>,
      )
    },
    async forgotView(context) {
      return context.render(
        <Document meta={forgotMeta}>
          <ForgotPage />
        </Document>,
      )
    },
    async forgotSubmit(context) {
      const parsed = parseSafe(ForgotForm, await context.request.formData())
      const withinLimits =
        parsed.success &&
        allowOnce(resetByIp, clientIp(context.request), RESET_IP_LIMIT) &&
        allowOnce(resetByEmail, parsed.value.email, RESET_EMAIL_LIMIT)
      if (parsed.success && withinLimits) {
        try {
          await auth.api.requestPasswordReset({
            body: { email: parsed.value.email, redirectTo: "/reset-password" },
          })
        } catch (error) {
          console.error("[auth] password reset request failed:", error)
        }
      }
      // Always show the same response so the endpoint can't probe accounts.
      return context.render(
        <Document meta={forgotMeta}>
          <ForgotPage sent />
        </Document>,
      )
    },
    async resetPasswordView(context) {
      const token = new URL(context.request.url).searchParams.get("token") ?? ""
      return context.render(
        <Document meta={resetPasswordMeta}>
          <ResetPasswordPage token={token || undefined} />
        </Document>,
      )
    },
    async resetPasswordSubmit(context) {
      const form = await context.request.formData()
      const parsed = parseSafe(ResetPasswordForm, form)
      const token = String(form.get("token") ?? "")
      const fail = (error: string) =>
        context.render(
          <Document meta={resetPasswordMeta}>
            <ResetPasswordPage token={token} error={error} />
          </Document>,
          { status: 400 },
        )
      if (!parsed.success) {
        return fail("This reset link is invalid. Request a new one.")
      }
      try {
        await auth.api.resetPassword({
          body: { newPassword: parsed.value.password, token: parsed.value.token },
        })
        return context.render(
          <Document meta={resetPasswordMeta}>
            <ResetPasswordPage token={token} done />
          </Document>,
        )
      } catch (error) {
        console.error("[auth] password reset failed:", error)
        return fail("This reset link is invalid or has expired. Request a new one.")
      }
    },
    async logout(context) {
      try {
        const result = await auth.api.signOut({
          headers: context.request.headers,
          returnHeaders: true,
        })
        return authRedirect("/", result.headers)
      } catch {
        return redirect("/", 303)
      }
    },
    async welcomeView(context) {
      const user = await accountUser(context.request, "/welcome")
      if (user instanceof Response) return user
      return renderWelcome(context, user)
    },
    async welcomeAction(context) {
      const user = await accountUser(context.request, "/welcome")
      if (user instanceof Response) return user
      // "Finish setup" and "Skip for now" both mean the guide has been seen; it stays reachable from the Console.
      await markOnboarded(user.id).catch((error) => console.error("onboarding flag failed:", error))
      return redirect(CONSOLE_PATH, 303)
    },
    async welcomeLink(context) {
      const user = await accountUser(context.request, "/welcome")
      if (user instanceof Response) return user
      const form = await context.request.formData().catch(() => null)
      const outcome = await serverActions.linkServerWithCode(user.id, form?.get("code"))
      if (outcome.ok) return redirect("/welcome?n=linked#connect", 303)
      return renderWelcome(context, user, { error: outcome.detail, status: outcome.status })
    },
    async settingsView(context) {
      const user = await accountUser(context.request, "/settings")
      if (user instanceof Response) return user
      return renderSettings(context, user)
    },
    async settingsExport(context) {
      const user = await accountUser(context.request, "/settings")
      if (user instanceof Response) return user
      if (!allowOnce(exportLimiter, user.id, 5)) {
        return renderSettings(context, user, { error: "You've downloaded your data a few times just now. Try again in a few minutes.", status: 429 })
      }
      const data = await exportPersonalData(user.id)
      return new Response(JSON.stringify({ exportedAt: new Date().toISOString(), ...data }, null, 2), {
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-disposition": 'attachment; filename="controller-data.json"',
          "cache-control": "no-store",
        },
      })
    },
    async settingsUnlink(context) {
      const user = await accountUser(context.request, "/settings")
      if (user instanceof Response) return user
      await deleteDiscordConnection(user.id)
      return redirect("/settings?n=unlinked", 303)
    },
    async settingsDeleteRuns(context) {
      const user = await accountUser(context.request, "/settings")
      if (user instanceof Response) return user
      const form = await context.request.formData().catch(() => null)
      if (form?.get("confirm") !== "yes") {
        return renderSettings(context, user, { error: "Tick the box to confirm.", status: 400 })
      }
      const removed = await deleteRunHistory(user.id)
      return redirect(`/settings?n=history-deleted&c=${removed}`, 303)
    },
    async settingsDeleteAccount(context) {
      const user = await accountUser(context.request, "/settings")
      if (user instanceof Response) return user
      const form = await context.request.formData().catch(() => null)
      const password = form?.get("password")
      const email = (user.email ?? "").toLowerCase()
      if (form?.get("confirm") !== "DELETE" || typeof password !== "string" || !password) {
        return renderSettings(context, user, { error: "Enter your password and type DELETE to confirm.", status: 400 })
      }
      const check = await checkAccountPassword(user, password)
      if (check === "limited") {
        return renderSettings(context, user, { error: "Too many wrong attempts. Wait a few minutes and try again.", status: 429 })
      }
      if (check === "wrong") {
        return renderSettings(context, user, { error: "That password isn't right.", status: 400 })
      }
      try {
        await deleteAccount(user.id, email)
      } catch (error) {
        console.error("account deletion failed:", error)
        return renderSettings(context, user, { error: "Could not delete the account right now. Nothing was removed; try again.", status: 503 })
      }
      try {
        const result = await auth.api.signOut({ headers: context.request.headers, returnHeaders: true })
        return authRedirect("/", result.headers)
      } catch {
        return redirect("/", 303)
      }
    },
    async settingsChangeEmail(context) {
      const user = await accountUser(context.request, "/settings")
      if (user instanceof Response) return user
      const form = await context.request.formData().catch(() => null)
      const rawEmail = form?.get("email")
      const newEmail = typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : ""
      const password = form?.get("password")
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail) || newEmail === (user.email ?? "").toLowerCase()) {
        return renderSettings(context, user, { error: "Enter a valid new email address.", status: 400 })
      }
      if (typeof password !== "string" || !password) {
        return renderSettings(context, user, { error: "Enter your password to confirm the change.", status: 400 })
      }
      if (!allowOnce(changeEmailByUser, user.id, CHANGE_EMAIL_LIMIT)) {
        return renderSettings(context, user, { error: "Too many attempts. Try again in a few minutes.", status: 429 })
      }
      const check = await checkAccountPassword(user, password)
      if (check === "limited") {
        return renderSettings(context, user, { error: "Too many wrong attempts. Wait a few minutes and try again.", status: 429 })
      }
      if (check === "wrong") {
        return renderSettings(context, user, { error: "That password isn't right.", status: 400 })
      }
      try {
        // Better Auth emails a verification link to the NEW address; the change applies only once
        // it is clicked, so a taken-over session still can't move the account.
        await auth.api.changeEmail({
          body: { newEmail, callbackURL: "/settings" },
          headers: context.request.headers,
        })
      } catch (error) {
        return renderSettings(context, user, { error: authError(error, "Could not start the email change. Try again."), status: 400 })
      }
      return redirect("/settings?n=email-sent", 303)
    },
    async dashboard() {
      // The dashboard page is gone; the Console overlay replaced it. Keep old links and bookmarks working.
      return redirect(CONSOLE_PATH, 303)
    },
    async home(context) {
      // The Console opens over the home page. Asking for it needs the same things a signed-in area does.
      if (new URL(context.request.url).searchParams.has("console")) {
        const user = await requireUser(context.request)
        if (!user) return redirect("/login?next=" + encodeURIComponent(CONSOLE_PATH), 303)
        const path = postAuthPath(user)
        if (path !== CONSOLE_PATH) return redirect(path, 303)
        // First time here: the walkthrough comes before the Console. Finishing or skipping it ends the redirect.
        if (!(await isOnboarded(user.id))) return redirect("/welcome", 303)
      }
      return context.render(<Document meta={homeMeta}><HomePage /></Document>)
    },
    privacy(context) {
      return context.render(<Document meta={privacyMeta}><PrivacyPage /></Document>)
    },
    terms(context) {
      return context.render(<Document meta={termsMeta}><TermsPage /></Document>)
    },
    docs(context) {
      return context.render(<Document meta={docsMeta}><DocsPage /></Document>)
    },
    about(context) {
      return context.render(<Document meta={aboutMeta}><AboutPage /></Document>)
    },
    announcements(context) {
      return context.render(<Document meta={announcementsMeta}><AnnouncementsPage /></Document>)
    },
    notFound(context) {
      return context.render(<Document meta={notFoundMeta}><NotFoundPage /></Document>, { status: 404 })
    },
  },
})
