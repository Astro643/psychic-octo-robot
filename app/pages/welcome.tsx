import type { Handle } from "remix/component"

import type { CoachResult } from "../lib/prompt-coach.ts"
import { EXAMPLE_PROMPTS, MAX_COACH_CHARS } from "../lib/prompt-coach.ts"
import type { PageMeta } from "../lib/page.ts"
import { Layout } from "../ui/chrome.tsx"
import { SubmitButton } from "../ui/submit-button.tsx"

export const meta: PageMeta = {
  title: "Welcome · Controller",
  robots: "noindex",
  styles: ["/site.css"],
}

export interface WelcomePageProps {
  email: string
  plan: "trial" | "free"
  trialEndsAt?: string | null
  needsVerification: boolean
  guildName: string | null
  discordConfigured: boolean
  inviteUrl: string | null
  runCount: number
  runsPerDay: number
  sandboxMinutes: number
  onboarded: boolean
  draft: string
  coach: CoachResult | null
  notice?: string
  error?: string
}

function Check(handle: Handle<{ done: boolean; label: string; detail?: string; href?: string }>) {
  return () => {
    const { done, label, detail, href } = handle.props
    return (
      <li class={done ? "wl-item wl-done" : "wl-item"}>
        <span class="wl-mark" aria-hidden="true">{done ? "✓" : "○"}</span>
        <span>
          {href && !done ? <a href={href}>{label}</a> : label}
          {detail ? <span class="wl-detail">{` — ${detail}`}</span> : null}
        </span>
      </li>
    )
  }
}

export function WelcomePage(handle: Handle<WelcomePageProps>) {
  return () => {
    const p = handle.props
    const planName = p.plan === "trial" ? "Trial" : "Free"
    return (
      <Layout>
        <div class="page welcome">
          <h1>{"Welcome to Controller"}</h1>
          <p class="lead">
            {"Describe what you want done in your Discord server. Controller plans it, shows you the plan, asks before anything risky, and runs it while you watch. This guide takes about five minutes."}
          </p>
          {p.notice ? <p class="auth-ok">{p.notice}</p> : null}
          {p.error ? <p class="auth-err">{p.error}</p> : null}

          <section class="wl-card" aria-labelledby="wl-checklist">
            <h2 id="wl-checklist">{"Your setup"}</h2>
            <ul class="wl-list">
              <Check done label="Account created" detail={p.email} />
              {p.needsVerification ? (
                <Check done={false} label="Verify your email" href="/verify" />
              ) : (
                <Check done label="Email ready" />
              )}
              <Check
                done
                label={`${planName} plan`}
                detail={p.plan === "trial" && p.trialEndsAt ? `ends ${new Date(p.trialEndsAt).toLocaleDateString()}` : undefined}
              />
              <Check
                done={Boolean(p.guildName)}
                label={p.guildName ? `Server connected: ${p.guildName}` : "Connect your Discord server"}
                href="#connect"
              />
              <Check done={p.runCount > 0} label="Run your first request" href="#first" />
            </ul>
          </section>

          <section class="wl-card" aria-labelledby="wl-how">
            <h2 id="wl-how">{"1. How it works"}</h2>
            <ol class="wl-steps">
              <li>
                <strong>{"You describe it."}</strong>
                {" Plain language: “create a text channel called announcements”."}
              </li>
              <li>
                <strong>{"You see the plan first."}</strong>
                {" Nothing runs until you press Run."}
              </li>
              <li>
                <strong>{"Risky steps ask again."}</strong>
                {" Deleting, kicking, banning and permission changes pause with a card showing exactly what will happen."}
              </li>
              <li>
                <strong>{"You watch it run."}</strong>
                {" Every step and result is shown live, and you can cancel at any time."}
              </li>
            </ol>
            <p class="wl-note">
              {"Open the Console from anywhere with "}
              <kbd>{"Ctrl"}</kbd>
              {" + "}
              <kbd>{"K"}</kbd>
              {" (or "}
              <kbd>{"⌘"}</kbd>
              {" + "}
              <kbd>{"K"}</kbd>
              {")."}
            </p>
          </section>

          <section id="connect" class="wl-card" aria-labelledby="wl-connect">
            <h2 id="wl-connect">{"2. Connect your server"}</h2>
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

          <section class="wl-card" aria-labelledby="wl-prompts">
            <h2 id="wl-prompts">{"3. Writing requests that work"}</h2>
            <p>
              {"A good request has three parts: "}
              <strong>{"an action"}</strong>
              {", "}
              <strong>{"a named target"}</strong>
              {", and "}
              <strong>{"any details"}</strong>
              {" such as the exact text. The more exact it is, the faster and more predictable the result."}
            </p>
            <div class="wl-compare" role="table" aria-label="Weak and strong requests">
              <div class="wl-row wl-head" role="row">
                <span role="columnheader">{"Instead of"}</span>
                <span role="columnheader">{"Write"}</span>
                <span role="columnheader">{"Why"}</span>
              </div>
              <div class="wl-row" role="row">
                <span role="cell">{"“make a channel for news”"}</span>
                <span role="cell">{"“Create a text channel called news”"}</span>
                <span role="cell">{"Say what to call it, and the type."}</span>
              </div>
              <div class="wl-row" role="row">
                <span role="cell">{"“tell everyone we're live”"}</span>
                <span role="cell">{"“Send “We're live!” to #announcements”"}</span>
                <span role="cell">{"Quote the exact message and name the channel."}</span>
              </div>
              <div class="wl-row" role="row">
                <span role="cell">{"“get rid of him”"}</span>
                <span role="cell">{"“Kick @username”"}</span>
                <span role="cell">{"Use the real name or an @mention, never “him” or “it”."}</span>
              </div>
              <div class="wl-row" role="row">
                <span role="cell">{"“clean up the old stuff”"}</span>
                <span role="cell">{"“Delete the channel old-news”"}</span>
                <span role="cell">{"Name each thing. Vague cleanups are refused or sent to the AI to guess."}</span>
              </div>
            </div>
            <ul class="wl-tips">
              <li>
                <strong>{"Several things at once?"}</strong>
                {" Join them with “and” or “then”. They run in the order you wrote them (up to 12 steps)."}
              </li>
              <li>
                <strong>{"Use names exactly as Discord shows them."}</strong>
                {" Channels with #, people with @, or paste an ID."}
              </li>
              <li>
                <strong>{"One goal per request."}</strong>
                {" Split big jobs so each part can be checked and approved."}
              </li>
              <li>
                <strong>{"Not sure what happened?"}</strong>
                {" Ask: “List the channels in my server”. Looking things up never changes anything."}
              </li>
            </ul>
          </section>

          <section id="coach" class="wl-card" aria-labelledby="wl-coach">
            <h2 id="wl-coach">{"4. Try the prompt coach"}</h2>
            <p>
              {"Type a request and press Check. The coach tells you how to improve it and shows what Controller would do with it. "}
              <strong>{"Nothing is run."}</strong>
            </p>
            <form method="get" action="/welcome" class="wl-coach">
              <label class="wl-label">
                {"Your request"}
                <textarea
                  name="draft"
                  rows={3}
                  maxlength={MAX_COACH_CHARS * 2}
                  placeholder="e.g. Create a text channel called announcements and send “Welcome!” to #announcements"
                  defaultValue={p.draft}
                />
              </label>
              <SubmitButton buttonClass="btn btn-sm" label="Check my request" pendingLabel="Checking…" />
            </form>
            {p.coach ? (
              <div class="wl-result" aria-live="polite">
                {p.coach.reading ? (
                  <p class="wl-reading">
                    {p.coach.reading.confident ? "Controller reads this as: " : "Controller isn't sure how to read this. "}
                    {p.coach.reading.confident ? <strong>{p.coach.reading.label}</strong> : "It may ask a question or hand it to the AI model."}
                  </p>
                ) : null}
                <ul class="wl-notes">
                  {p.coach.notes.map((note) => (
                    <li key={note.text} class={`wl-note-${note.level}`}>
                      <span class="wl-badge">{note.level === "good" ? "Good" : note.level === "warn" ? "Fix" : "Tip"}</span>
                      {note.text}
                    </li>
                  ))}
                </ul>
                {p.coach.instantPlan ? (
                  <div class="wl-plan">
                    <p class="wl-plan-title">{"It would do exactly this:"}</p>
                    <ol>
                      {p.coach.instantPlan.map((step, i) => (
                        <li key={`${i}-${step}`}>
                          <code>{step}</code>
                        </li>
                      ))}
                    </ol>
                  </div>
                ) : null}
              </div>
            ) : null}
            <h3 class="wl-sub">{"Requests to start with"}</h3>
            <div class="wl-examples">
              {EXAMPLE_PROMPTS.map((group) => (
                <div key={group.group} class="wl-example-group">
                  <p class="wl-example-title">{group.group}</p>
                  <p class="wl-example-why">{group.why}</p>
                  <ul>
                    {group.prompts.map((example) => (
                      <li key={example}>
                        <a href={`/welcome?draft=${encodeURIComponent(example)}#coach`}>
                          <code>{example}</code>
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>

          <section class="wl-card" aria-labelledby="wl-safe">
            <h2 id="wl-safe">{"5. Approvals and safety"}</h2>
            <ul class="wl-tips">
              <li>
                <strong>{"It only touches the server you linked."}</strong>
                {" Anything pointing elsewhere is refused."}
              </li>
              <li>
                <strong>{"Hard-to-undo steps always ask."}</strong>
                {" Deleting channels or roles, kicking, banning, unbanning, permission changes and every HTTP request wait for your Approve or Reject. The card shows real names, and the permissions being changed."}
              </li>
              <li>
                <strong>{"Approvals wait for you."}</strong>
                {" A pending approval stays for 24 hours, then the run ends."}
              </li>
              <li>
                <strong>{"Read what you approve."}</strong>
                {" Text the agent reads from Discord messages or web pages can try to steer it. If a card asks for something you didn't request, reject it."}
              </li>
              <li>
                <strong>{"You can stop any run."}</strong>
                {" Use Cancel in the Console."}
              </li>
            </ul>
          </section>

          <section id="first" class="wl-card" aria-labelledby="wl-first">
            <h2 id="wl-first">{"6. Your first request"}</h2>
            <p>{"Open the Console and try these, in order:"}</p>
            <ol class="wl-steps">
              <li>
                <code>{"List the channels in my server"}</code>
                {" (read only)."}
              </li>
              <li>
                <code>{"Create a text channel called controller-test"}</code>
                {" (adds something small)."}
              </li>
              <li>
                <code>{"Delete the channel controller-test"}</code>
                {" (watch it ask for approval, then clean up)."}
              </li>
            </ol>
            <p>
              <a class="btn btn-primary" href="/dashboard">{"Open the Console"}</a>
            </p>
          </section>

          <section class="wl-card" aria-labelledby="wl-plan">
            <h2 id="wl-plan">{"7. Your plan and limits"}</h2>
            <p>
              {`You're on the ${planName} plan: up to ${p.runsPerDay} agent runs a day and ${p.sandboxMinutes} minutes of sandbox time a day for commands. `}
              {p.plan === "trial"
                ? "Your Trial includes browser automation and an open sandbox network."
                : "Free runs use a restricted sandbox network and no browser automation."}
              {" "}
              <a href="/plan">{"Change plan"}</a>
            </p>
          </section>

          <section class="wl-card" aria-labelledby="wl-data">
            <h2 id="wl-data">{"8. Your data is yours"}</h2>
            <p>
              {"Finished runs are deleted automatically after 30 days. You can download everything we hold, delete your run history, disconnect your server, or delete your account at any time from "}
              <a href="/settings">{"Settings"}</a>
              {"."}
            </p>
          </section>

          <form method="post" action="/welcome" class="wl-finish">
            <input type="hidden" name="action" value="finish" />
            <SubmitButton
              buttonClass="btn btn-primary"
              label={p.onboarded ? "Back to the Console" : "Finish setup"}
              pendingLabel="Saving…"
            />
            {p.onboarded ? null : (
              <button class="btn btn-sm" type="submit" name="action" value="skip" formnovalidate>
                {"Skip for now"}
              </button>
            )}
          </form>
        </div>
      </Layout>
    )
  }
}
