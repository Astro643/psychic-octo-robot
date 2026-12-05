import type { Handle } from "remix/component"

import type { PageMeta } from "../lib/page.ts"
import { SubmitButton } from "../ui/submit-button.tsx"
import { Tour } from "../ui/tour.tsx"

export const meta: PageMeta = {
  title: "Welcome · Controller",
  robots: "noindex",
  styles: ["/site.css"],
}

export interface WelcomePageProps {
  email: string
  guildName: string | null
  discordConfigured: boolean
  inviteUrl: string | null
  onboarded: boolean
  notice?: string
  error?: string
}

const QUIZ = [
  {
    id: "name",
    goal: "You want a channel for news.",
    weak: "make a channel for news",
    strong: "Create a text channel called news",
    why: "It says what to call the channel, and which type.",
    flip: false,
  },
  {
    id: "message",
    goal: "You want to announce that you're live.",
    weak: "tell everyone we're live",
    strong: "Send “We're live!” to #announcements",
    why: "It quotes the exact message and names the channel.",
    flip: true,
  },
  {
    id: "target",
    goal: "You want an old channel gone.",
    weak: "clean up the old stuff",
    strong: "Delete the channel old-news",
    why: "It names the exact thing. Vague cleanups are refused or left to the AI to guess.",
    flip: false,
  },
]

export function WelcomePage(handle: Handle<WelcomePageProps>) {
  return () => {
    const p = handle.props
    return (
      <>
        <main class="ob" data-tour-root="" data-tour-user={p.email}>
          <h1 class="sr-only">{"Welcome to Controller"}</h1>

          <div class="ob-frame">
          <div class="ob-box">
            <div class="ob-head">
              <span class="ob-brand">{"Controller"}</span>
              <span class="ob-count" data-ob="count" />
            </div>
            <div class="ob-bar"><i data-ob="bar" /></div>
            <ol class="ob-steps">
              {[
                ["practice", "Practice run"],
                ["connect", "Connect server"],
                ["requests", "Clear requests"],
                ["finish", "Open Console"],
              ].map(([id, name]) => (
                <li key={id} data-ob-step={id}>{name}</li>
              ))}
            </ol>
            <h2 class="ob-title" data-ob="title" tabindex={-1} />
            <p class="ob-text" data-ob="text" />
            <p class="ob-hint" data-ob="hint" aria-live="polite" />
            <div class="ob-foot">
              <button type="button" class="ob-btn" data-tour-act="back">{"Back"}</button>
              <button type="button" class="ob-link" data-tour-act="skip">{"Skip this step"}</button>
              <button type="button" class="ob-btn ob-btn-main" data-tour-act="next">{"Next"}</button>
            </div>
            {p.onboarded ? null : (
              <button class="ob-link ob-exit" type="submit" form="ob-finish" name="action" value="skip">
                {"Skip setup"}
              </button>
            )}
          </div>

          <div class="ob-stage">
            <section
              class="ob-card"
              aria-label="Practice run"
              data-tour-step="practice"
              data-tour-task="practice"
              data-tour-title="Try a practice run"
              data-tour-text="Press Run on the sample plan, then decide on the approval. Risky steps always ask first. This is pretend: nothing touches your server."
            >
            <div class="wl-practice">
              <p class="wl-tag">{"Practice · nothing is run"}</p>
              <p class="wl-bubble">{"Delete the channel old-news"}</p>
              <div class="wl-panel" data-practice-panel="plan">
                <p class="wl-panel-title">{"Plan"}</p>
                <p><code>{"1. delete channel #old-news"}</code></p>
                <div class="wl-actions">
                  <button type="button" class="btn btn-sm btn-primary" data-practice-act="approval">{"Run"}</button>
                  <button type="button" class="btn btn-sm" data-practice-act="cancelled">{"Cancel"}</button>
                </div>
              </div>
              <div class="wl-panel wl-panel-ask" data-practice-panel="approval">
                <p class="wl-panel-title">{"Approval needed"}</p>
                <p>{"Deleting a channel is hard to undo, so Controller waits for you."}</p>
                <p><code>{"delete channel #old-news"}</code></p>
                <div class="wl-actions">
                  <button type="button" class="btn btn-sm btn-primary" data-practice-act="approved">{"Approve"}</button>
                  <button type="button" class="btn btn-sm" data-practice-act="rejected">{"Reject"}</button>
                </div>
              </div>
              {[
                { id: "approved", title: "Completed", text: "You approved, so the step ran. In a real server the channel would now be gone." },
                { id: "rejected", title: "Rejected", text: "You said no, so the channel was not deleted. Reject anything you didn't ask for." },
                { id: "cancelled", title: "Cancelled", text: "You cancelled at the plan, so nothing ran at all." },
              ].map((end) => (
                <div key={end.id} class="wl-panel" data-practice-panel={end.id}>
                  <p class="wl-panel-title">{end.title}</p>
                  <p>{end.text}</p>
                  <div class="wl-actions">
                    <button type="button" class="btn btn-sm" data-practice-act="plan">{"Try again"}</button>
                  </div>
                </div>
              ))}
            </div>
            </section>

            <section
              id="connect"
              class="ob-card"
              aria-label="Connect your server"
              data-tour-step="connect"
              data-tour-title={p.guildName ? "Your server is connected" : "Connect your server"}
              data-tour-text={
                p.guildName
                  ? "Controller acts only on this server. On to the next step."
                  : p.discordConfigured
                    ? "Add the bot, type /link in your server, then paste the code here. You can also do this later."
                    : "Linking isn't available here yet. You can carry on and connect later."
              }
              data-tour-next={p.guildName || !p.discordConfigured ? "Next" : "I'll do this later"}
            >
            {p.notice ? <p class="auth-ok" role="status">{p.notice}</p> : null}
            {p.error ? <p class="auth-err" role="alert">{p.error}</p> : null}
            {p.guildName ? (
              <p class="auth-ok">{`Connected to ${p.guildName}. Controller only ever acts on this one server.`}</p>
            ) : !p.discordConfigured ? (
              <p class="wl-note">{"Discord linking isn't set up on this deployment yet. Ask whoever runs it, then come back."}</p>
            ) : (
              <>
                <ol class="wl-steps">
                  <li>
                    {p.inviteUrl ? <a href={p.inviteUrl} target="_blank" rel="noopener noreferrer">{"Add the bot to your server"}</a> : "Add the bot to your server"}
                    {". You need the Manage Server permission there."}
                  </li>
                  <li>
                    {"In your server, type "}
                    <code>{"/link"}</code>
                    {". The bot replies, privately to you, with a short code like "}
                    <code>{"DGF-GFJ"}</code>
                    {"."}
                  </li>
                  <li>{"Paste the code here. It expires after a few minutes; run /link again for a new one."}</li>
                </ol>
                <form method="post" action="/welcome/link" class="wl-inline">
                  <label class="wl-label">
                    {"Link code"}
                    <input name="code" autoComplete="off" autoCapitalize="characters" spellcheck={false} placeholder="DGF-GFJ" maxlength={12} required />
                  </label>
                  <SubmitButton buttonClass="btn btn-primary" label="Connect server" pendingLabel="Connecting…" />
                </form>
              </>
            )}
            <details class="wl-more">
              <summary>{"Before your first request: check the bot's role"}</summary>
              <ul>
                <li>
                  {"Discord only lets a bot manage roles that sit "}
                  <strong>{"below"}</strong>
                  {" its own role. In Server Settings → Roles, drag the bot's role above any role you want it to assign or edit."}
                </li>
                <li>{"If a channel has special permissions, the bot needs access to that channel to act in it."}</li>
                <li>{"Controller never pings @everyone, @here or roles in messages it sends."}</li>
              </ul>
            </details>
            </section>

            <section
              class="ob-card"
              aria-label="Writing requests"
              data-tour-step="requests"
              data-tour-task="quiz"
              data-tour-title="Pick the clearer request"
              data-tour-text="A good request has an action, a named target and any details. Choose the better one in each pair."
            >
            {QUIZ.map((q) => {
              const options = [
                { answer: "wrong", text: q.weak },
                { answer: "right", text: q.strong },
              ]
              if (q.flip) options.reverse()
              return (
                <div key={q.id} class="wl-question" data-question={q.id} role="group" aria-label={q.goal}>
                  <p class="wl-goal">{q.goal}</p>
                  <div class="wl-options">
                    {options.map((option) => (
                      <button key={option.answer} type="button" class="wl-option" data-answer={option.answer}>
                        {`“${option.text}”`}
                      </button>
                    ))}
                  </div>
                  <p class="wl-why" role="status">{q.why}</p>
                </div>
              )
            })}
            </section>

            <form
              id="ob-finish"
              method="post"
              action="/welcome"
              class="ob-card ob-finish"
              data-tour-step="finish"
              data-tour-final=""
              data-tour-title="You're ready"
              data-tour-text="Open the Console and describe what you want done."
            >
              <span class="ob-done" aria-hidden="true">{"✓"}</span>
              <p class="ob-lead">{"Try this first"}</p>
              <p class="ob-sample">{"List the channels in my server"}</p>
              <p>{"It only reads, so nothing in your server changes."}</p>
              <input type="hidden" name="done" value="1" />
              <button class="btn btn-primary" type="submit" name="action" value="finish">
                {p.onboarded ? "Back to the Console" : "Open the Console"}
              </button>
            </form>
          </div>
          </div>
        </main>
        <Tour />
      </>
    )
  }
}
