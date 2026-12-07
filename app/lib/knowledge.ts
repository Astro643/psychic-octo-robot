import { modalLlmEnabled } from "./modal-llm.ts";

const FACTS = [
  "Product: Controller — agentic automation for Discord servers. Users sign in on the website, open the Console (button on every page, or Ctrl/⌘+K), and use it in two modes. Chat is for ordinary conversation and questions; if a request needs action, chat shows the plan right in the conversation with Run and Cancel buttons. Cowork is where people connect their Discord server (run /link in the server as someone with Manage Server, then enter the 6-letter code the bot gives, like DGF-GFJ), describe a task in plain language, review the summary, and press Run.",
  "Agent flow: describe a goal -> the agent drafts a summary (or answers a question / asks for clarification) -> you press Run -> the agent works one tool step at a time, reading each result before choosing the next -> live status appears in the Console. A single run is capped at 12 steps.",
  "Tools the agent can use: Discord server tools (inspect the server, create/rename/delete channels, create/rename/delete roles and edit role permissions, set or remove channel permission overwrites, list members, add or remove member roles, kick/ban/unban members, read and send messages), web search, HTTP requests, a shell in an isolated sandbox, and — on the Trial plan only — a headless browser. On the Free plan sandbox commands are limited to 30 seconds and the sandbox can only reach package registries and code hosts (npm, PyPI, GitHub, Debian/Ubuntu mirrors); on the Trial plan commands can run up to 120 seconds with open internet access. Discord tools only act on the one Discord server the person linked to their account.",
  "Approvals: these pause the run until the user approves or rejects them: deleting channels or roles, kicking/banning/unbanning members, changing role permissions or channel permission overwrites, adding or removing a member's role, and every HTTP request (the approval card shows the exact URL, body and headers). On the Trial plan, once the agent has read Discord messages or web content, opening a web page or running a shell command also asks first. The card text is generated from the real action, not written by the agent. Reading and sending messages, creating channels and roles, and renaming do not need approval. Pending approvals expire (and count as rejected) after 24 hours.",
  "Plans: Trial = full access for 30 days, claimable once per account, including browser automation. Free = core tools including a restricted sandbox shell (30-second commands, limited network), but no browser automation, and a daily run limit (10 runs per 24 hours by default). Users can switch plans at /plan; when a trial ends the plan resets and the user chooses again. There is no payment step.",
  "Accounts: email + password. A verification email is sent after the plan is chosen when email delivery is configured, and the Console stays locked until the address is verified. Password resets are emailed from /forgot and the link expires after 1 hour. At most 3 accounts can be created per network per 24 hours.",
  "Request statuses and their exact meanings:",
  "- Processing: the agent is working on the request right now.",
  "- Approval required: the run is paused until the user approves or rejects a risky step.",
  "- Completed: the run finished. The result note shows the agent's final answer and a short list of what it did.",
  "- Failed: something went wrong; the note says what. Nothing is retried automatically — run it again.",
  "- Cancelled: the user stopped it. Steps that already ran are not undone.",
  "- No response: the Console stopped tracking a request that stayed unfinished for over a day.",
  "- Expired: the server no longer has a record of the request.",
  "Data retention: finished requests (prompt, steps, outputs and results) are deleted automatically after 30 days. The browser keeps the last 50 requests and the last 40 Console chat messages in local storage on the user's own device. Console chat messages are not stored on the server. People can download their data as JSON, delete their run history, disconnect their Discord server and delete their account themselves at /settings.",
  "Onboarding: new accounts see a short interactive walkthrough at /welcome before the Console, one card at a time: a practice run with a pretend approval, connecting a Discord server with /link, and a pick-the-clearer-request exercise (action, named target, exact quoted text). It can be skipped, and replayed from Settings. The Console is an overlay (Open Console button or Ctrl/Cmd+K) with a Settings link; there is no separate dashboard page.",
  "System status: GET /api/public/status shows the current system status.",
  "HTTP API (all JSON; session cookie or the operator's bearer key): POST /api/controller/agent/preview {prompt}; POST /api/controller/agent/execute {agent_plan}; GET /api/controller/agent/status/:id; POST /api/controller/agent/cancel/:id; POST /api/controller/agent/approve/:id {approval_token, approved}; GET /api/public/status; POST /api/controller/chat {message, history} (Console chat; may return a task to plan).",
  "AI models: all models are self-hosted on infrastructure we operate — no third-party AI provider (Google, OpenAI, Anthropic or similar) receives user data. Common Discord actions are planned by deterministic code (a fast lane) before any model is called.",
  "Context: Controller is live. It is not affiliated with Discord Inc.",
].join("\n");

export function knowledgeFacts() {
  const status = modalLlmEnabled()
    ? "Live status: All systems operational (self-hosted model endpoint configured)."
    : "Live status: DEGRADED — MODAL_LLM_URL is not configured, so AI features will fail.";
  return `${FACTS}\n\n${status}`;
}
