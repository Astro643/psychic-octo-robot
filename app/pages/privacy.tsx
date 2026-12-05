import type { PageMeta } from "../lib/page.ts"
import { ContactLine, Layout } from "../ui/chrome.tsx"

export const meta: PageMeta = {
  title: "Privacy Policy · Controller",
  description: "What Controller collects, why, who it is shared with and how long it is kept.",
  styles: ["/site.css"],
}

export function PrivacyPage() {
  return () => (
    <Layout>
      <div class="page">
        <h1>Privacy Policy</h1>
        <p class="lead">What Controller handles, why, and for how long.</p>
      </div>

      <div class="prose">
        <p class="updated">Last updated: December 3, 2026</p>

        <h2>Who this covers</h2>
        <p>
          This policy applies to the Controller website, its Console, and the Discord bot account the Service operates
          (together, the "Service"). The Service lets a signed-in user describe changes to a Discord server in plain
          language and have an AI agent plan and carry them out.
        </p>

        <h2>What we handle</h2>
        <ul>
          <li>
            <b>Your account.</b> Your email address, your password (stored only as a hash), a display name taken from
            your email, your chosen plan and trial dates, and whether your email is verified. For each signed-in session
            we also store a session token, the IP address and the browser details it was created from.
          </li>
          <li>
            <b>Your requests.</b> The goal you type into the Console and the plan preview drafted from it.
          </li>
          <li>
            <b>Request history.</b> For every request: its status, each step the agent took, the output of every tool it
            used, and its final answer. This includes anything the agent read along the way: the server's name and ID,
            channels, roles, member lists (IDs, usernames, nicknames and roles), recent messages from channels it was
            asked to read, web pages, responses to HTTP requests, and output from the sandbox. It also records the
            actions the agent took, such as bans, kicks and deletions.
          </li>
          <li>
            <b>Sandbox and browser sessions.</b> Shell commands run in an isolated environment and, on the Trial plan,
            web pages open in a headless browser session. Both belong to a single request and are released when it ends.
          </li>
          <li>
            <b>Console chat.</b> Messages you send in Chat mode are used to write a reply. We do not store them on our
            servers; the chat history stays in your browser. To limit abuse, the server keeps a short-lived
            per-account message counter in memory for about a minute.
          </li>
          <li>
            <b>Sign-up limit.</b> To limit abuse, a keyed hash of your IP address (not the address itself) is stored when
            an account is created, and used to cap sign-ups per network.
          </li>
        </ul>
        <p>
          We do not continuously read or store the messages members post in your server. The agent reads messages only
          when a request asks it to, and what it reads is kept in that request's history as described above.
        </p>

        <h2>How we use it</h2>
        <p>
          Only to run the Service: to sign you in, to turn your goal into a plan, to carry it out on your server, to show
          you the result, to send verification and password-reset emails, and to enforce plan limits and prevent abuse.
          We do not sell your data, show advertising, or run third-party analytics scripts on the website.
        </p>

        <h2>Who it is shared with</h2>
        <ul>
          <li>
            <b>Self-hosted AI models.</b> Your goal, the plan, and everything in a request's working conversation,
            including tool outputs such as server information, messages the agent read and web page text, are processed
            by AI models that run on infrastructure we operate. No third-party AI provider (Google, OpenAI, Anthropic or
            similar) receives this data.
          </li>
          <li>
            <b>Discord.</b> The agent carries out actions on the server you linked through Discord's API. We store the server's ID and name with your account until you disconnect it, and short-lived link codes for up to 10 minutes.
          </li>
          <li>
            <b>Web search, browsing and HTTP requests.</b> Search queries are sent to DuckDuckGo. When the agent opens a
            page or makes an HTTP request, the site it contacts receives the request, including any text the agent puts
            in it, along with our servers' network address. On the Trial plan, pages are opened through Steel's
            headless browser service.
          </li>
          <li>
            <b>Sandbox provider.</b> Shell commands run in an isolated environment provided by Modal.
          </li>
          <li>
            <b>Maileroo.</b> Your email address and the message are sent to our email provider to deliver verification
            and password-reset emails.
          </li>
          <li>
            <b>Better Auth (only if the operator turns it on).</b> If the operator enables Better Auth's hosted
            dashboard, account events such as sign-ups and sign-ins are reported to it for security and analytics.
          </li>
          <li>
            <b>Google Fonts.</b> Pages load the Geist and Geist Mono typefaces from Google Fonts, so Google receives your
            IP address and browser details when a page loads. Google handles that data under its own privacy policy.
          </li>
          <li>
            <b>Hosting.</b> Render hosts the website and Prisma hosts the database (Prisma Postgres), where your account and request
            data is stored. Both may keep standard technical logs such as IP address and request time.
          </li>
        </ul>

        <h2>How long we keep it</h2>
        <ul>
          <li>
            Finished requests, including their steps, tool outputs and results, are deleted automatically 30 days after
            they finish. Requests still running or waiting for your approval are kept until they finish.
          </li>
          <li>Expired sessions and expired verification and password-reset tokens are deleted automatically.</li>
          <li>The hashed sign-up counter entries are deleted automatically after 24 hours.</li>
          <li>Your account details are kept until you delete your account, which you can do yourself in Settings.</li>
          <li>
            Your browser keeps a list of your last 50 requests and your last 40 chat messages in its local
            storage. They stay on your device, and you can clear them any time in your browser settings.
          </li>
        </ul>

        <h2>Security</h2>
        <p>
          Connections use HTTPS, passwords are stored as hashes, and risky actions pause for your approval before they
          run. No system is perfectly secure, so please use a strong, unique password and keep your Discord account
          secure.
        </p>

        <h2>Your choices</h2>
        <p>
          In Settings you can download everything we hold about you as a JSON file, delete your request history,
          disconnect your Discord server, and delete your account. Deleting your account removes your account
          details, request history, server connection and sign-in sessions, and cancels anything still running.
          You can also stop all Discord activity at any time by removing the bot from your server. For anything
          Settings does not cover, contact us using the details below. Otherwise request history is removed
          automatically after 30 days.
        </p>

        <h2>Children</h2>
        <p>
          The Service is intended for people who meet Discord's minimum age requirement and is not directed at children.
        </p>

        <h2>Changes</h2>
        <p>If we change this policy, we will update the date above. Continued use after a change means you accept it.</p>

        <h2>Contact</h2>
        <p>
          Questions about this policy: <ContactLine />
        </p>
      </div>
    </Layout>
  )
}
