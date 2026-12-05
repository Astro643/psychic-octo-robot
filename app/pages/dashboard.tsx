import { Frame } from "remix/component"
import type { Handle } from "remix/component"

import type { PageMeta } from "../lib/page.ts"
import { routes } from "../routes.ts"
import { Layout } from "../ui/chrome.tsx"
import { RefreshFrame } from "../ui/refresh-frame.tsx"
import { SubmitButton } from "../ui/submit-button.tsx"

export const meta: PageMeta = {
  title: "Console · Controller",
  robots: "noindex",
  styles: ["/site.css"],
}

export interface DashboardPageProps {
  email?: string
  plan?: string | null
  trialEndsAt?: string | null
}

export function DashboardPage(handle: Handle<DashboardPageProps>) {
  return () => {
    const { email, plan, trialEndsAt } = handle.props
    return (
      <Layout>
        <div class="page">
          <h1>{"Console"}</h1>
          <p class="lead">
            {"Describe a goal below. Your agent audits it, plans it, and runs it — watch every step live."}
          </p>
          <div class="dash-meta">
            {email ? (
              <p class="mono" style={{ color: "var(--faint)", fontSize: "13px" }}>
                {"Signed in as "}
                <code>{email}</code>
              </p>
            ) : null}
            <p class="mono" style={{ color: "var(--faint)", fontSize: "13px" }}>
              {"Plan: "}
              <strong>{plan === "trial" ? "Trial" : "Free"}</strong>
              {plan === "trial" && trialEndsAt
                ? ` — ends ${new Date(trialEndsAt).toLocaleDateString()}`
                : ""}
              {" · "}
              <a href="/plan">{"change plan"}</a>
              {" · "}
              <a href="/welcome">{"setup guide"}</a>
              {" · "}
              <a href="/settings">{"settings"}</a>
            </p>
          </div>
          <p class="mono" style={{ color: "var(--faint)", fontSize: "13px" }}>
            {"Tip: press ⌘K / Ctrl+K anywhere to open the console."}
          </p>
        </div>
        <section class="runs" aria-labelledby="runs-title">
          <div class="runs-head">
            <h2 id="runs-title">{"Recent runs"}</h2>
            <RefreshFrame frame="recent-runs" />
            {/* A GET form that reloads only the named frame. data-rmx-src is the frame's request URL; the action stays
                /dashboard, so the address bar does too, and with scripts off the form simply reloads the page. */}
            <form
              method="get"
              action={routes.dashboard.href()}
              data-rmx-target="recent-runs"
              data-rmx-src={routes.framesRuns.href()}
              data-rmx-history="replace"
              data-rmx-reset-scroll="manual"
              data-rmx-reset-focus="manual"
            >
              <SubmitButton buttonClass="btn btn-sm" label="Refresh" pendingLabel="Refreshing…" />
            </form>
          </div>
          <Frame
            name="recent-runs"
            src={routes.framesRuns.href()}
            fallback={<p class="runs-empty">{"Loading recent runs…"}</p>}
          />
        </section>
        <form method="post" action="/logout" class="dash-out">
          <SubmitButton buttonClass="btn btn-sm" label="Sign out" pendingLabel="Signing out…" />
        </form>
      </Layout>
    )
  }
}
