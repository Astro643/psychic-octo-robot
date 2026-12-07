import type { PageMeta } from "../lib/page.ts"
import { Layout } from "../ui/chrome.tsx"

export const meta: PageMeta = {
  title: "Announcements · Controller",
  description: "What's new in Controller — shipped changes, models, and how your data is handled.",
  styles: ["/site.css"],
}

export function AnnouncementsPage() {
  return () => (
    <Layout>
      <div class="page">
        <h1>Announcements</h1>
        <p class="lead">What changed, what shipped, and how your data is handled.</p>
      </div>

      <div class="prose">
        <h2>
          Task is now Cowork <span class="ann-tag">Live</span>
        </h2>
        <p class="updated">December 2026</p>
        <p>
          The Task tab has been renamed <strong>Cowork</strong>. Same two modes — Chat for talking, Cowork for
          describing work — with a name that says what it does: you and the agent working side by side. Nothing
          about how runs, plans, or approvals work has changed.
        </p>

        <h2>
          Subagents for big research tasks <span class="ann-tag">Live</span>
        </h2>
        <p class="updated">December 2026</p>
        <p>
          On the Trial plan, a run that needs several independent lookups — searching the web, reading channels,
          listing roles — can now hand them to <strong>subagents</strong>: parallel helpers with their own context
          that each do the research and report back one summary. You see them as a single step in the run, and
          every subagent is capped per run and per day so a big task can't run away with your limits.
        </p>
        <p>
          The same release made runs remember more: the agent's task list and working notes are now computed from
          what the run actually did — resolved channel and role IDs carry forward between steps instead of being
          looked up again — and consecutive read-only steps run in parallel, so multi-step tasks finish faster.
        </p>

        <h2>
          Controller is live <span class="ann-tag">Live</span>
        </h2>
        <p class="updated">December 2026</p>
        <p>
          The agent pipeline: a deterministic fast lane for everyday Discord actions and a general model for
          everything else — all self-hosted.
        </p>

        <h2>
          No third-party AI providers <span class="ann-tag">Live</span>
        </h2>
        <p class="updated">December 2026</p>
        <p>
          Controller does not use Gemini, OpenAI, Anthropic, or any hosted LLM API. Every model runs on infrastructure we
          operate, so your prompts, server data, and tool results are not sent to a third-party AI company. That is a
          deliberate choice: your Discord server's contents stay between you, us, and Discord.
        </p>
        <p>
          What does leave our systems: the tool calls the agent makes on your behalf (Discord API actions you approve,
          web requests you request, shell commands in disposable sandboxes). Sandboxes hold no secrets and are destroyed
          when the run ends.
        </p>

        <h2>
          A fast lane for everyday actions <span class="ann-tag">Live</span>
        </h2>
        <p class="updated">December 2026</p>
        <p>
          Common requests — sending messages, managing channels and roles, inspecting your server — are now planned by
          deterministic code instead of a model. That means faster responses, no invented IDs, and predictable behavior
          for the actions people request most.
        </p>

        <h2>
          One model, kept honest <span class="ann-tag">Live</span>
        </h2>
        <p class="updated">December 2026</p>
        <p>
          The separate Discord specialist model has been retired: everyday Discord work is planned by the deterministic
          fast lane, and everything else goes to the main model, which now carries its own task list, working notes and
          an end-of-run review on every task.
        </p>

        <h2>
          The Console <span class="ann-tag ann-tag-old">Earlier</span>
        </h2>
        <p class="updated">November 2026</p>
        <p>
          Controller opened up as a Console overlay on the site — open it from any page or with Ctrl/⌘+K. Chat is for
          questions and conversation; the task tab (now Cowork) is where you describe work, review the plan the agent
          drafts, and press Run.
        </p>

        <h2>
          Connect your Discord server <span class="ann-tag ann-tag-old">Earlier</span>
        </h2>
        <p class="updated">November 2026</p>
        <p>
          Linking is per-server and per-account: run <code>/link</code> inside your Discord server (needs Manage
          Server), get a 6-letter code, and enter it in the Console. One server per account, one account per server —
          the bot only ever acts where you connected it.
        </p>

        <h2>
          Plans, approvals, and limits <span class="ann-tag ann-tag-old">Earlier</span>
        </h2>
        <p class="updated">November 2026</p>
        <p>
          Trial is full access for 30 days; Free keeps the core toolsets with a restricted sandbox. Anything hard to
          undo — deletes, bans, permission changes, every web request — pauses the run until you approve it, and the
          approval card shows the real action, not the agent's wording.
        </p>

        <h2>
          Sandboxes and account controls <span class="ann-tag ann-tag-old">Earlier</span>
        </h2>
        <p class="updated">November 2026</p>
        <p>
          Every run gets its own disposable sandbox — shell commands on all plans, a headless browser on Trial — with
          no shared state and no secrets inside. Accounts verify by email, support password reset, and can export
          their data, delete run history, or delete the account entirely from Settings.
        </p>
      </div>
    </Layout>
  )
}
