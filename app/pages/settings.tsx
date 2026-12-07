import type { Handle } from "remix/component"

import type { PageMeta } from "../lib/page.ts"
import { Layout } from "../ui/chrome.tsx"
import { SubmitButton } from "../ui/submit-button.tsx"

export const meta: PageMeta = {
  title: "Settings · Controller",
  robots: "noindex",
  styles: ["/site.css"],
}

export interface SettingsPageProps {
  email: string
  plan: "trial" | "free"
  guildName: string | null
  runCount: number
  notice?: string
  error?: string
}

export function SettingsPage(handle: Handle<SettingsPageProps>) {
  return () => {
    const p = handle.props
    return (
      <Layout>
        <div class="page welcome">
          <h1>{"Settings"}</h1>
          <p class="lead">{"Your account, your connected server, and your data."}</p>
          {p.notice ? <p class="auth-ok">{p.notice}</p> : null}
          {p.error ? <p class="auth-err">{p.error}</p> : null}

          <section class="wl-card" aria-labelledby="st-account">
            <h2 id="st-account">{"Account"}</h2>
            <p>
              <code>{p.email}</code>
              {` · ${p.plan === "trial" ? "Trial" : "Free"} plan · `}
              <a href="/plan">{"change plan"}</a>
              {" · "}
              <a href="/welcome">{"replay onboarding"}</a>
            </p>
            <form method="post" action="/settings/change-email" class="wl-stack">
              <label class="wl-label">
                {"New email"}
                <input type="email" name="email" autoComplete="email" required />
              </label>
              <label class="wl-label">
                {"Password"}
                <input type="password" name="password" autoComplete="current-password" required />
              </label>
              <SubmitButton buttonClass="btn btn-sm" label="Change email" pendingLabel="Sending…" />
            </form>
          </section>

          <section class="wl-card" aria-labelledby="st-server">
            <h2 id="st-server">{"Connected server"}</h2>
            {p.guildName ? (
              <>
                <p>{`Controller is connected to ${p.guildName}. Disconnecting stops it acting there; the bot stays in your server until you remove it in Discord.`}</p>
                <form method="post" action="/settings/unlink">
                  <SubmitButton buttonClass="btn btn-sm" label="Disconnect server" pendingLabel="Disconnecting…" />
                </form>
              </>
            ) : (
              <p>
                {"No server connected. "}
                <a href="/welcome#connect">{"Connect one"}</a>
                {"."}
              </p>
            )}
          </section>

          <section class="wl-card" aria-labelledby="st-export">
            <h2 id="st-export">{"Download your data"}</h2>
            <p>
              {"A JSON file with your account details, your connected server, and every run we still hold (prompts, plans, steps and results)."}
            </p>
            <p>
              <a class="btn btn-sm" href="/settings/export" download="controller-data.json">{"Download my data"}</a>
            </p>
          </section>

          <section class="wl-card" aria-labelledby="st-runs">
            <h2 id="st-runs">{"Delete run history"}</h2>
            <p>
              {`You have ${p.runCount} stored run${p.runCount === 1 ? "" : "s"}. Deleting removes your prompts, plans, step logs and results. A run that is still going is cancelled first. This can't be undone, and it doesn't change anything already done in Discord.`}
            </p>
            <form method="post" action="/settings/delete-runs" class="wl-inline">
              <label class="wl-check">
                <input type="checkbox" name="confirm" value="yes" required />
                {"Delete all my run history"}
              </label>
              <SubmitButton buttonClass="btn btn-sm wl-danger" label="Delete history" pendingLabel="Deleting…" />
            </form>
          </section>

          <section class="wl-card wl-danger-zone" aria-labelledby="st-delete">
            <h2 id="st-delete">{"Delete account"}</h2>
            <p>
              {"Permanently deletes your account, run history, server connection and sign-in sessions. Running work is cancelled. It can't be undone."}
            </p>
            <form method="post" action="/settings/delete-account" class="wl-stack">
              <label class="wl-label">
                {"Password"}
                <input type="password" name="password" autoComplete="current-password" required />
              </label>
              <label class="wl-label">
                {"Type DELETE to confirm"}
                <input name="confirm" autoComplete="off" spellcheck={false} placeholder="DELETE" required />
              </label>
              <SubmitButton buttonClass="btn btn-sm wl-danger" label="Delete my account" pendingLabel="Deleting…" />
            </form>
          </section>

          <form method="post" action="/logout" class="account-out">
            <SubmitButton buttonClass="btn btn-sm" label="Sign out" pendingLabel="Signing out…" />
          </form>
        </div>
      </Layout>
    )
  }
}
