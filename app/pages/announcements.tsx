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
      </div>
    </Layout>
  )
}
