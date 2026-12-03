import type { PageMeta } from "../lib/page.ts"
import { ContactLine, Layout } from "../ui/chrome.tsx"

export const meta: PageMeta = {
  title: "Terms of Service · Controller",
  description: "The rules for using Controller.",
  styles: ["/site.css"],
}

export function TermsPage() {
  return () => (
    <Layout>
      <div class="page">
        <h1>Terms of Service</h1>
        <p class="lead">The simple rules for using Controller.</p>
      </div>

      <div class="prose">
        <p class="updated">Last updated: November 26, 2026</p>

        <h2>Agreement</h2>
        <p>
          By creating an account, adding the Controller bot to a server or using its website (the "Service"), you agree
          to these terms. If you do not agree, please do not use the Service. The Service is currently in a closed beta.
        </p>

        <h2>Who may use it</h2>
        <p>
          The Service is for people who are authorised to manage the Discord server it is connected to. You must follow
          Discord's Terms of Service and Community Guidelines, and you must be old enough to use Discord. You are
          responsible for your account and for keeping your password secure.
        </p>

        <h2>What the Service does</h2>
        <p>
          The Service turns your written goals into a plan, which you review and run. An AI agent then carries out the
          plan one step at a time. On your Discord server it can create, rename and delete channels and roles, change
          role and channel permissions, add and remove member roles, read and send messages, and kick, ban and unban
          members. It can also search the web, make HTTP requests and run shell commands in an isolated sandbox, and on
          the Trial plan it can use a headless browser.
        </p>

        <h2>Plans</h2>
        <p>
          The Trial plan gives full access for 30 days and can be claimed once per account. The Free plan has the core
          tools, including a restricted sandbox shell (30-second commands, and network access limited to package registries
          and code hosts), but no browser automation, and a daily limit on runs. When a trial ends, your plan resets
          and you choose again. We may change plans, limits or pricing, and we may add paid plans in the future.
        </p>

        <h2>Your responsibility</h2>
        <ul>
          <li>You are responsible for the goals you submit, the steps you approve, and what they do to your server and its members.</li>
          <li>Some actions cannot be undone, including deleting channels and roles and removing members. Cancelling a request does not undo steps that already ran.</li>
          <li>The AI can misunderstand a request or make mistakes. Read the summary, review every approval prompt, and check the results.</li>
          <li>The agent reads web pages, messages and other outside content that it does not control. Treat anything it reports from such sources with care.</li>
        </ul>

        <h2>Acceptable use</h2>
        <p>
          Do not use the Service to harass or harm people, to spam, to evade bans, to break Discord's rules or the law, to
          try to bypass its limits or approval steps, to attack other systems through the HTTP, browser or sandbox
          tools, or to attempt to access anything that is not yours.
        </p>

        <h2>Safeguards are not a guarantee</h2>
        <p>
          Approval prompts, step limits and plan limits are safeguards, not a promise that every request will be handled
          correctly. They can fail, and you remain responsible for what you approve and run.
        </p>

        <h2>AI support</h2>
        <p>
          Support in the chat widget is answered by an AI assistant (with a backup assistant if it is down), not by
          people. If both are unavailable, support is temporarily down. Its answers can be incomplete or wrong, so verify
          anything important yourself. The assistant cannot see or change your server.
        </p>

        <h2>Availability</h2>
        <p>
          The Service is provided "as is" and "as available". It may be interrupted, changed or discontinued, and it
          depends on third-party services such as Discord, Google and our hosting and sandbox providers that we do not
          control.
        </p>

        <h2>Suspension</h2>
        <p>We may limit or end access to the Service for anyone who breaks these terms or misuses it.</p>

        <h2>Limitation of liability</h2>
        <p>
          To the fullest extent the law allows, we are not liable for indirect or consequential losses, or for loss of
          data, members or content on your server, arising from your use of the Service. Nothing in these terms limits
          liability that cannot be limited by law.
        </p>

        <h2>Privacy</h2>
        <p>
          How we handle data is described in the <a href="/privacy">Privacy Policy</a>.
        </p>

        <h2>Changes</h2>
        <p>
          We may update these terms. If we do, we will change the date above, and continued use means you accept the new
          terms.
        </p>

        <h2>Contact</h2>
        <p>
          Questions about these terms: <ContactLine />
        </p>
      </div>
    </Layout>
  )
}
