import type { PageMeta } from "../lib/page.ts"
import { Layout, PREFETCH } from "../ui/chrome.tsx"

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
          Controller is out of closed beta. The agent pipeline is now: a deterministic fast lane for everyday Discord
          actions, a Discord specialist model for server work, and a general model for everything else — all self-hosted.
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
          A specialist for Discord work <span class="ann-tag">Live</span>
        </h2>
        <p class="updated">December 2026</p>
        <p>
          Discord-domain requests route to a purpose-built specialist model before the general model sees them. Ambiguous
          or non-Discord work goes straight to the main model, so each request lands on the smallest model that can handle
          it.
        </p>
      </div>
    </Layout>
  )
}
