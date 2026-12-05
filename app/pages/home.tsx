import type { PageMeta } from "../lib/page.ts"
import { inviteHref } from "../lib/site-config.ts"
import { CONSOLE, Layout, PREFETCH } from "../ui/chrome.tsx"
import { CONSOLE_PATH } from "../ui/paths.ts"

export const meta: PageMeta = {
  title: "Controller · Agentic infrastructure for Discord",
  description:
    "Agentic infrastructure for Discord. Describe a goal in plain language, review the plan, and an AI agent carries it out step by step.",
  styles: ["/site.css"],
}

const PARTS = [
  [
    "Your own agent",
    "Every request gets its own AI agent. It drafts a plan for you to review, then works step by step, reading each result before choosing the next. All models are self-hosted — no third-party AI provider sees your data.",
  ],
  [
    "Durable workflows",
    "Each request runs as a durable run. It can pause for your approval or run for minutes, and it keeps going after you close the Console, even across a server restart.",
  ],
  [
    "Limits in code, not just prompts",
    "The agent proposes, Controller's own code checks. Inputs are validated, tools only act on the configured server, and risky steps wait for your approval.",
  ],
  [
    "Visible end to end",
    "Live status for every request, and a live system status card right in the corner of the site.",
  ],
] as const

const CAPABILITIES = [
  ["Structure", "Create categories and channels, rename them, lock them down or remove them when you are done."],
  ["Roles", "Make roles with exactly the permissions you choose, then hand them out or take them back."],
  ["Moderation", "Kick, ban or unban members and add or remove their roles, with approval for the risky ones."],
  [
    "Research",
    "Search the web, read pages, write the summary and post it to Discord, all from one goal. Every plan includes a sandboxed shell, and the Trial plan adds open internet access, longer commands and a headless browser.",
  ],
] as const

const SAFEGUARDS = [
  ["Preview first.", "You see the agent's plan before anything runs, and unclear requests get a question instead of an action."],
  [
    "You approve the risky steps.",
    "Deleting channels or roles, kicking or banning members and changing permissions pause until you approve them.",
  ],
  ["Fails safe.", "If the model endpoint is unavailable, the request fails rather than guessing."],
  ["Cancel any time.", "Stop a request from the Console whenever you like. Steps that already ran are not undone."],
  ["Capped.", "A single request is limited to 12 steps, so one mistake cannot snowball."],
  ["Your server only.", "Link a server with /link. The Discord tools only act on the server you linked."],
] as const

const STEPS = [
  ["Sign in", "Create an account and pick a plan: a 30-day Trial with everything, or Free with the core tools."],
  ["State the goal", "Write it the way you would tell a person, then review the plan. No commands to learn."],
  ["Let the agents run it", "The agent works through the plan one step at a time, pauses for your approval on risky steps, and the status updates live."],
] as const

function Cta() {
  return () => (
    <div class="cta">
      {inviteHref ? (
        <>
          <a class="btn btn-primary" href={inviteHref}>Add to Discord</a>
          <a class="btn" href={CONSOLE_PATH} {...CONSOLE}>Open Console</a>
        </>
      ) : (
        <a class="btn btn-primary" href={CONSOLE_PATH} {...CONSOLE}>Open Console</a>
      )}
    </div>
  )
}

/** Headline block for the left rail. One oversized mark behind the type is the only decoration. */
function HomeRail() {
  return () => (
    <>
      <div class="rail-art" aria-hidden="true">
        <svg viewBox="0 0 24 24">
          <path d="M2.5 5h19L12 20.5z" fill="currentColor" />
        </svg>
      </div>
      <a class="rail-pill" href="/announcements" {...PREFETCH}>
        <span>Live</span>
        <span class="bar" aria-hidden="true">|</span>
        <b>Announcements</b>
        <span aria-hidden="true">→</span>
      </a>
      <h1 class="rail-title">
        Agentic
        <br />
        infrastructure <span class="dim">for Discord.</span>
      </h1>
      <div class="cta">
        {inviteHref ? (
          <>
            <a class="btn btn-primary" href={inviteHref}>Add to Discord</a>
            <a class="btn" href={CONSOLE_PATH} {...CONSOLE}>Open Console</a>
          </>
        ) : (
          <>
            <a class="btn btn-primary" href={CONSOLE_PATH} {...CONSOLE}>Open Console</a>
            <a class="btn" href="/docs" {...PREFETCH}>Read the docs</a>
          </>
        )}
      </div>
    </>
  )
}

export function HomePage() {
  return () => (
    <Layout rail={<HomeRail />}>
      <section class="block first" id="intro">
        <div class="head">
          <h2>Overview</h2>
        </div>
        <p class="lead big">
          Give your server <b>agents that do the work.</b> State a goal in plain language. A dedicated AI agent plans
          it, researches, decides each next step and acts, and a durable run keeps it going until it is done.
        </p>
        <div class="demo" role="group" aria-label="Example request">
          <div class="demo-bar">
            <span>Example request</span>
          </div>
          <div class="demo-body">
            <div class="bubble">Create a #tournament-rules channel and post the rules in it</div>
            <div class="row">
              <span class="badge s-completed">
                <i />
                Completed
              </span>
              <span class="mono">2 steps</span>
            </div>
            <div class="steps-mini">
              <div>
                <b>1</b> create #tournament-rules <span class="done">· done</span>
              </div>
              <div>
                <b>2</b> post the rules in #tournament-rules <span class="done">· done</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="block">
        <div class="head">
          <h2>Infrastructure, not another bot.</h2>
          <p>Four parts work together so a request can be checked, planned and finished without you babysitting it.</p>
        </div>
        <div class="cells two">
          {PARTS.map(([title, text]) => (
            <div class="cell" key={title}>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section class="block">
        <div class="head">
          <h2>What your agents can do.</h2>
          <p>Anything an owner does by hand, from one sentence.</p>
        </div>
        <div class="cells two">
          {CAPABILITIES.map(([title, text]) => (
            <div class="cell" key={title}>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section class="block">
        <div class="head">
          <h2>Three steps. No setup screens.</h2>
        </div>
        <div class="cells">
          {STEPS.map(([title, text], index) => (
            <div class="cell" key={title}>
              <span class="num">{"0" + String(index + 1)}</span>
              <h3>{title}</h3>
              <p>{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section class="block">
        <div class="head">
          <h2>Autonomy with you in control.</h2>
          <p>Agents are only worth it if you can trust them. These protections are built in, not bolted on.</p>
        </div>
        <div class="plus-box">
          <ul class="plus-list">
            {SAFEGUARDS.map(([title, text]) => (
              <li key={title}>
                <span>
                  <b>{title}</b> {text}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section class="band">
        <h2>Put agents to work on your server.</h2>
        <p class="lead">Open the Console and hand over your first goal.</p>
        <Cta />
      </section>
    </Layout>
  )
}
