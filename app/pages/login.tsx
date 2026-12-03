import type { Handle } from "remix/component"

import type { PageMeta } from "../lib/page.ts"
import { SubmitButton } from "../ui/submit-button.tsx"

export const meta: PageMeta = {
  title: "Sign in · Controller",
  robots: "noindex",
  styles: ["/site.css"],
}

export interface LoginPageProps {
  error?: string
  email?: string
  next?: string
}

export function LoginPage(handle: Handle<LoginPageProps>) {
  return () => {
    const { error, email, next } = handle.props
    return (
      <main class="auth-wrap">
        <section class="auth-hero">
          <a class="auth-brand" href="/">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M2.5 5h19L12 20.5z" fill="currentColor" />
            </svg>
            Controller
          </a>
          <h1>
            {"THE FUTURE"}
            <br />
            {"OF AGENTS"}
          </h1>
          <p>
            {"Describe a goal in plain language. An agent audits it, plans it, and runs it — while you watch every step."}
          </p>
        </section>
        <section class="auth-card">
          <h2>{"Welcome back"}</h2>
          <p class="sub">{"Sign in to your Console."}</p>
          {error ? <p class="auth-err">{error}</p> : null}
          <form method="post" action="/login" autoComplete="on">
            {next ? <input type="hidden" name="next" value={next} /> : null}
            <label>
              {"Email"}
              <input name="email" type="email" required autoComplete="email" defaultValue={email} />
            </label>
            <label>
              {"Password"}
              <input name="password" type="password" required autoComplete="current-password" />
            </label>
            <SubmitButton buttonClass="btn btn-primary" label="Sign in" pendingLabel="Signing in…" />
          </form>
          <p class="auth-alt">
            <a href="/forgot">{"Forgot your password? Reset it"}</a>
          </p>
          <p class="auth-alt">
            {"New here? "}
            <a href={next ? "/signup?next=" + encodeURIComponent(next) : "/signup"}>{"Create account"}</a>
          </p>
        </section>
      </main>
    )
  }
}
