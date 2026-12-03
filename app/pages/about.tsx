import type { PageMeta } from "../lib/page.ts"
import { CONSOLE, Layout, PREFETCH } from "../ui/chrome.tsx"

export const meta: PageMeta = {
  title: "About · Controller",
  description: "Why I built Controller, what I put first, and what comes next.",
  styles: ["/site.css"],
}

export function AboutPage() {
  return () => (
    <Layout>
      <div class="page">
        <h1>About</h1>
        <p class="lead">Why I built Controller, what I put first, and what comes next.</p>
        <div class="cta">
          <a class="btn btn-primary" href="/dashboard" {...CONSOLE}>Open Console</a>
          <a class="btn" href="/docs" {...PREFETCH}>Read the docs</a>
        </div>
      </div>

      <div class="prose">
        <h2>Why it exists</h2>
        <p>
          Most Discord bots do one simple thing at a time: you run a command and get a response. I wanted something that
          could do agentic tasks and Discord actions in the same request, so you can describe a goal in plain language and
          have it planned, researched and carried out.
        </p>
        <p>Controller is that. An agent works out the plan, and the Discord side is carried out for you.</p>

        <h2>Safety comes first</h2>
        <p>
          Controller can change a real server, so the limits live in the code that runs each step, not just in the AI's
          instructions.
        </p>
        <ul>
          <li>
            <b>You approve the risky steps.</b> Deleting channels or roles, kicking or banning members, changing
            permissions and data-changing HTTP requests pause until you approve them.
          </li>
          <li>
            <b>Checked and capped.</b> Discord inputs are validated before they are sent, the tools only act on the one
            configured server, and a run is limited to 12 steps.
          </li>
          <li>
            <b>Isolated by default.</b> Shell commands run in a sandbox made for one request and removed when it ends.
          </li>
        </ul>
        <p>
          Outside content such as web pages and messages is treated as data rather than instructions, but AI can still
          be fooled, which is why the approval step matters. The full list is in the <a href="/docs#safety">Docs</a>.
        </p>

        <h2>What’s next</h2>
        <p>
          Controller is in a closed beta. Before I add anything new, I want to make it safer and more predictable, and to
          keep the site and its policies in step with what it actually does.
        </p>
        <p>After that, the goal is to grow the catalogue of actions it can take.</p>
      </div>
    </Layout>
  )
}
