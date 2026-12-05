import type { PageMeta } from "../lib/page.ts"
import { Layout } from "../ui/chrome.tsx"
import { DocSpy } from "../ui/doc-spy.tsx"

export const meta: PageMeta = {
  title: "Docs · Controller",
  description:
    "How to use Controller: getting started, writing goals, plans, request statuses, safety and how requests run under the hood.",
  styles: ["/site.css"],
}

const SECTIONS = [
  ["getting-started", "Getting started"],
  ["goals", "Writing good goals"],
  ["plans", "Plans"],
  ["statuses", "Request statuses"],
  ["how-it-runs", "How a request runs"],
  ["safety", "Safety"],
  ["support", "Support"],
] as const

export function DocsPage() {
  return () => (
    <Layout>
      <div class="page">
        <h1>Docs</h1>
        <p class="lead">How to use Controller, what your agent does with a goal, and what every status means.</p>
        <ul class="toc">
          {SECTIONS.map(([id, title]) => (
            <li key={id}>
              <a href={"#" + id}>{title}</a>
            </li>
          ))}
        </ul>
      </div>

      <DocSpy />
      <div class="prose">
        <h2 id="getting-started">Getting started</h2>
        <p>
          Controller turns plain-language goals into actions on your server. Create an account, pick a plan, verify your
          email if asked, and open the Console (the "Open Console" button on any page, or Ctrl/⌘+K). Describe a goal,
          review the summary, and press Run.
        </p>
        <p>If you need help, switch the Console to Chat mode and ask.</p>

        <h2 id="goals">Writing good goals</h2>
        <p>Write the goal the way you would tell a person. A few habits get better plans:</p>
        <ul>
          <li>
            <b>Name the exact targets.</b> "Rename #general to #lobby" beats "tidy up my channels".
          </li>
          <li>
            <b>One outcome per request.</b> Several small requests are easier to review, track and cancel than one giant
            one.
          </li>
          <li>
            <b>Questions are free.</b> Ask "how many roles does my server have?" — questions get answers, not actions.
          </li>
        </ul>

        <h2 id="plans">Plans</h2>
        <ul>
          <li>
            <b>Trial.</b> Full access for 30 days, including browser automation, a longer shell timeout and an open sandbox network. It can be claimed once per account. When it ends, your plan resets and you choose again.
          </li>
          <li>
            <b>Free.</b> The core tools: Discord actions, web search, HTTP requests and a shell in an isolated sandbox. Shell
            commands are limited to 30 seconds, and the sandbox can only reach package registries and code hosts (npm,
            PyPI, GitHub, Debian and Ubuntu mirrors). No browser automation, and a daily limit on runs (10 per 24
            hours by default).
          </li>
        </ul>
        <p>
          You can switch plans any time on the <a href="/plan">plan page</a>.
        </p>

        <h2 id="statuses">Request statuses</h2>
        <ul>
          <li>
            <b>Processing.</b> The agent is working on the request right now.
          </li>
          <li>
            <b>Approval required.</b> The run is paused on a risky step. Press Approve or Reject in the Console. If
            nobody answers within 24 hours, the step is rejected and the run carries on.
          </li>
          <li>
            <b>Completed.</b> The run finished. The result note shows the agent's answer and a short list of what it did.
          </li>
          <li>
            <b>Failed.</b> Something went wrong; the note says what. Nothing is retried on its own — run it again.
          </li>
          <li>
            <b>Cancelled.</b> You stopped it. Steps that already ran are not undone.
          </li>
          <li>
            <b>No response.</b> The Console stopped tracking a request that stayed unfinished for over a day.
          </li>
          <li>
            <b>Expired.</b> The server no longer has a record of the request, for example because it was deleted after
            30 days.
          </li>
        </ul>

        <h2 id="how-it-runs">How a request runs</h2>
        <p>
          When you press Run, Controller starts a durable run. The agent works one step at a time, reads each result,
          and chooses the next step, up to 12 steps per run. Every step is recorded so you can review exactly what
          happened. Progress is saved as it goes, so a run picks up where it left off if the server
          restarts.
        </p>
        <p>
          Besides Discord actions, the agent can search the web, make HTTP requests and run shell commands in an
          isolated sandbox that exists only for that request and is removed when the run ends. On the Trial plan the
          sandbox has open internet access and commands can run for up to 120 seconds, and the agent can also open
          pages in a headless browser.
        </p>

        <h2 id="safety">Safety</h2>
        <ul>
          <li>
            <b>You approve the risky steps.</b> Deleting channels or roles, kicking, banning or unbanning members,
            adding or removing a member's role, changing role or channel permissions, and every HTTP request (even a
            read) all pause until you approve them.
          </li>
          <li>
            <b>Your server only.</b> The Discord tools only act on the server you linked with /link, and their inputs are
            checked before anything is sent to Discord.
          </li>
          <li>
            <b>Capped.</b> A single run is limited to 12 steps, and the Free plan has a daily run limit.
          </li>
          <li>
            <b>Cancel any time.</b> Stop a request from the Console. Steps that already ran are not undone.
          </li>
          <li>
            <b>Small footprint.</b> Finished requests, with their steps and outputs, are deleted automatically after 30
            days, and you can download or delete your data, or your whole account, at any time in Settings.
          </li>
        </ul>
        <p>
          The agent also reads outside content such as web pages and messages. It is told to treat that content as data,
          not instructions, but AI can still be fooled, so read every approval prompt before you press Approve.
        </p>

        <h2 id="support">Support and status</h2>
        <p>
          The chat bubble on every page shows live system status and an AI assistant that answers questions about
          Controller, around the clock.
        </p>
      </div>

      <div class="faq">
        <details>
          <summary>Do I need to learn commands?</summary>
          <div class="ans">
            <p>No. Just describe what you want in plain language. Controller drafts a plan for you to review.</p>
          </div>
        </details>
        <details>
          <summary>What happens when I cancel a request?</summary>
          <div class="ans">
            <p>
              The remaining steps never run. Steps that already finished are not undone — if a channel was already
              renamed, it stays renamed.
            </p>
          </div>
        </details>
        <details>
          <summary>Why did my request fail?</summary>
          <div class="ans">
            <p>
              The status message says what went wrong — usually a missing channel or a permission Discord refused. Fix
              the detail and run it again; nothing is retried on its own.
            </p>
          </div>
        </details>
        <details>
          <summary>Is Controller affiliated with Discord?</summary>
          <div class="ans">
            <p>No. Controller is an independent product and is not affiliated with or endorsed by Discord Inc.</p>
          </div>
        </details>
      </div>
    </Layout>
  )
}
