import { clientEntry, css, on, ref } from "remix/component"
import type { Handle } from "remix/component"

import { api, reason, store } from "./client.ts"
import { chatReply } from "../lib/replies.ts"
import { localChatReply, localPlanReply, warmLocalChat } from "./local-chat.ts"
import { CONSOLE_PATH } from "./paths.ts"

const LABELS: Record<string, string> = {
  processing: "Running",
  running: "Running",
  awaiting_approval: "Approval required",
  cancelled: "Cancelled",
  completed: "Completed",
  failed: "Failed",
  stalled: "No response",
  unknown: "Expired",
}
// "stalled" and "unknown" are set by the Console itself: a request that stays unfinished for over a day,
// or one the server no longer has a record of.
const FINAL = new Set(["cancelled", "completed", "failed", "unknown", "stalled"])

const STORE_KEY = "console_history_v2"
const CHAT_KEY = "console_chat_v1"
const MODE_KEY = "console_mode_v1"
const MAX_CHAT_ITEMS = 40
const MAX_ITEMS = 50
const POLL_MS = 1500
const SLOW_POLL_MS = 10_000
const SESSION_RETRY_MS = 30_000
const GIVE_UP_MS = 26 * 60 * 60 * 1000
const SLOW_API_MS = 45_000

interface OpItem {
  id: string
  prompt: string
  ts: number
  status: string
  note: string
  approval?: { approval_token: string; label?: string; tool?: string }
  approvalPending?: boolean
}

type Mode = "chat" | "task"

interface ChatMsg {
  role: "user" | "assistant"
  text: string
  started?: boolean
}

interface DiscordStatus {
  connected: boolean
  configured: boolean
  guild?: { id: string; name: string } | null
  invite_url?: string | null
}

interface PreviewData {
  complete?: boolean
  incomplete?: boolean
  question?: string
  summary?: string
  agent_plan?: Record<string, unknown>
  answered_by?: string
}

// Poll fast while a request is fresh, then back off. A long-running request does not need a call every 1.5s.
const pollDelay = (item: OpItem, now: number) => {
  const age = now - item.ts
  return age < 30_000 ? 0 : age < 5 * 60_000 ? 5000 : SLOW_POLL_MS
}

const stamp = (ts: number) => {
  const date = new Date(ts)
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
  return date.toDateString() === new Date().toDateString()
    ? time
    : date.toLocaleDateString([], { month: "short", day: "numeric" }) + " " + time
}

const paletteStyle = css({
  "@keyframes cp-in": {
    from: { opacity: "0", transform: "translateY(-8px) scale(.985)" },
    to: { opacity: "1", transform: "none" },
  },
  position: "fixed",
  inset: 0,
  zIndex: 90,
  display: "flex",
  justifyContent: "center",
  alignItems: "flex-start",
  padding: "12vh 16px 16px",
  background: "rgba(0,0,0,.32)",
  backdropFilter: "blur(3px)",
  opacity: 0,
  visibility: "hidden",
  pointerEvents: "none",
  transition: "opacity .16s ease,visibility 0s linear .16s",
  "&.open": { opacity: 1, visibility: "visible", pointerEvents: "auto", transitionDelay: "0s" },
  "& .cp-panel": {
    width: "min(860px,100%)",
    maxHeight: "min(640px,78dvh)",
    display: "flex",
    flexDirection: "column",
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: "16px",
    boxShadow: "0 30px 90px -24px rgba(0,0,0,.4),0 0 0 1px rgba(0,0,0,.03)",
    overflow: "hidden",
    letterSpacing: "-.011em",
  },
  "&.open .cp-panel": { animation: "cp-in .18s cubic-bezier(.2,.8,.2,1)" },
  "& .cp-head": {
    flex: "none",
    display: "flex",
    alignItems: "center",
    gap: "12px",
    padding: "6px 14px 6px 24px",
    borderBottom: "1px solid var(--border-soft)",
  },
  "& .cp-input": {
    flex: 1,
    minWidth: 0,
    font: "400 17px var(--sans)",
    letterSpacing: "inherit",
    color: "var(--ink)",
    background: "transparent",
    border: 0,
    outline: "none",
    padding: "16px 0",
  },
  "& .cp-input::placeholder": { color: "var(--faint)" },
  "& .cp-keys": { display: "flex", alignItems: "center", gap: "8px" },
  "& .cp-go": {
    width: "34px",
    height: "34px",
    borderRadius: "10px",
    border: 0,
    padding: 0,
    cursor: "pointer",
    display: "grid",
    placeItems: "center",
    color: "var(--faint)",
    background: "#F2F2F2",
    transition: "background .15s ease,color .15s ease",
  },
  "& .cp-go svg": { width: "16px", height: "16px", display: "block" },
  "& .cp-head.ready .cp-go": { color: "#fff", background: "var(--btn)" },
  "& .cp-head.ready .cp-go:hover": { background: "#000" },
  "& .cp-go:disabled": { opacity: ".5", cursor: "progress" },
  "& .cp-esc": {
    font: "500 12px var(--mono)",
    color: "var(--muted)",
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: "6px",
    padding: "6px 8px",
    cursor: "pointer",
  },
  "& a.cp-esc": { textDecoration: "none" },
  "& .cp-esc:hover": { color: "var(--ink)", background: "#F5F5F5" },
  "& .cp-hint": { flex: "none", margin: 0, padding: 0, fontSize: "13px", color: "var(--muted)", maxHeight: 0, overflow: "hidden" },
  "& .cp-hint.on": { padding: "10px 24px", maxHeight: "80px", borderBottom: "1px solid var(--border-soft)" },
  "& .cp-hint.err": { color: "var(--rose)" },
  "& .cp-list": { flex: 1, minHeight: "300px", overflow: "auto", padding: "6px 8px 10px" },
  "& .cp-top": {
    flex: "none",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    padding: "10px 14px 10px 16px",
    borderBottom: "1px solid var(--border-soft)",
  },
  "& .cp-tabs": {
    display: "inline-flex",
    gap: "2px",
    padding: "3px",
    background: "var(--canvas)",
    border: "1px solid var(--border-soft)",
    borderRadius: "11px",
  },
  "& .cp-tab": {
    display: "inline-flex",
    alignItems: "center",
    gap: "7px",
    font: "500 13px var(--sans)",
    letterSpacing: "0",
    color: "var(--muted)",
    background: "transparent",
    border: 0,
    borderRadius: "8px",
    padding: "7px 16px",
    cursor: "pointer",
    transition: "color .15s ease,background .15s ease",
  },
  "& .cp-tab:hover": { color: "var(--ink)" },
  "& .cp-tab[aria-selected=true]": { color: "var(--ink)", background: "var(--surface)", boxShadow: "0 1px 2px rgba(0,0,0,.08)" },
  "& .cp-dot": { width: "6px", height: "6px", borderRadius: "50%", background: "var(--emerald)" },
  "& .cp-chat": { display: "flex", flexDirection: "column", gap: "14px", padding: "14px 16px 8px" },
  "& .cp-msg": { maxWidth: "86%", fontSize: "15px", lineHeight: 1.55, wordBreak: "break-word", whiteSpace: "pre-wrap" },
  "& .cp-msg.user": {
    alignSelf: "flex-end",
    color: "var(--ink)",
    background: "var(--canvas)",
    border: "1px solid var(--border-soft)",
    borderRadius: "14px 14px 4px 14px",
    padding: "9px 14px",
  },
  "& .cp-msg.bot": { alignSelf: "flex-start", color: "var(--ink)" },
  "& .cp-msg.typing": { color: "var(--faint)" },
  "& .cp-started": {
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
    marginTop: "10px",
    font: "500 12px var(--sans)",
    color: "var(--ink-2)",
    background: "var(--canvas)",
    border: "1px solid var(--border-soft)",
    borderRadius: "999px",
    padding: "6px 6px 6px 12px",
  },
  "& .cp-started button": {
    font: "500 12px var(--sans)",
    color: "#000",
    background: "var(--emerald)",
    border: 0,
    borderRadius: "999px",
    padding: "5px 11px",
    cursor: "pointer",
  },
  "& .cp-empty": { margin: 0, padding: "90px 24px", textAlign: "center", fontSize: "14px", color: "var(--faint)" },
  "& .cp-server": {
    display: "flex",
    alignItems: "center",
    gap: "10px",
    margin: "6px 8px 0",
    padding: "10px 14px",
    fontSize: "13px",
    color: "var(--ink-2)",
    background: "var(--canvas)",
    border: "1px solid var(--border-soft)",
    borderRadius: "10px",
  },
  "& .cp-server .cp-dot": { flex: "none" },
  "& .cp-server b": { fontWeight: 600, color: "var(--ink)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  "& .cp-server button": {
    marginLeft: "auto",
    font: "500 12px var(--sans)",
    color: "var(--muted)",
    background: "transparent",
    border: 0,
    padding: "4px 6px",
    cursor: "pointer",
  },
  "& .cp-server button:hover": { color: "var(--rose)" },
  "& .cp-connect": { padding: "44px 28px 28px", maxWidth: "460px", margin: "0 auto", textAlign: "center" },
  "& .cp-connect h3": { margin: "0 0 8px", font: "600 18px var(--sans)", letterSpacing: "-.02em", color: "var(--ink)" },
  "& .cp-connect p": { margin: "0 0 22px", fontSize: "14px", lineHeight: 1.55, color: "var(--muted)" },
  "& .cp-connect code": { font: "500 13px var(--mono)", color: "var(--ink)", background: "var(--canvas)", border: "1px solid var(--border-soft)", borderRadius: "6px", padding: "1px 6px" },
  "& .cp-code-form": { display: "flex", gap: "8px", justifyContent: "center" },
  "& .cp-code": {
    width: "170px",
    font: "600 20px var(--mono)",
    letterSpacing: ".18em",
    textAlign: "center",
    textTransform: "uppercase",
    color: "var(--ink)",
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: "10px",
    padding: "11px 8px",
    outline: "none",
  },
  "& .cp-code::placeholder": { color: "var(--faint)", letterSpacing: ".18em" },
  "& .cp-code:focus": { borderColor: "var(--ink)" },
  "& .cp-code-go": {
    font: "500 14px var(--sans)",
    color: "#fff",
    background: "var(--btn)",
    border: 0,
    borderRadius: "10px",
    padding: "0 18px",
    cursor: "pointer",
  },
  "& .cp-code-go:disabled": { opacity: ".5", cursor: "progress" },
  "& .cp-code-err": { margin: "12px 0 0", fontSize: "13px", color: "var(--rose)" },
  "& .cp-connect .cp-sub": { margin: "20px 0 0", fontSize: "13px", color: "var(--muted)" },
  "& .cp-connect .cp-sub a": { color: "var(--ink)", textDecoration: "underline", textUnderlineOffset: "3px" },
  "& .cp-preview": { padding: "18px 24px 24px" },
  "& .cp-answered-by": { color: "var(--muted)", fontWeight: 400, fontSize: "12px" },
  "& .cp-preview-question": {
    margin: "0 0 14px",
    padding: "12px 14px",
    borderRadius: "10px",
    background: "#FFEBC7",
    color: "#8A4B04",
    fontSize: "14px",
  },
  "& .cp-preview-summary": { color: "var(--muted)", fontSize: "14px", margin: "0 0 18px" },
  "& .cp-preview-actions": { display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "20px" },
  "& .cp-preview-btn": {
    font: "500 13px var(--sans)",
    color: "var(--muted)",
    background: "transparent",
    border: "1px solid var(--border)",
    borderRadius: "999px",
    padding: "9px 14px",
    cursor: "pointer",
  },
  "& .cp-preview-run, & .op-approve": {
    color: "#000",
    background: "var(--emerald)",
    borderColor: "var(--emerald)",
  },
  "& .cp-preview-btn:disabled": { opacity: ".5", cursor: "progress" },
  "& .cp-label": { margin: 0, padding: "14px 16px 8px", font: "500 13px var(--sans)", color: "var(--faint)", letterSpacing: "0" },
  "& .cp-row": {
    display: "grid",
    gridTemplateColumns: "minmax(0,1fr) auto",
    gap: "12px",
    alignItems: "start",
    padding: "12px 16px",
    borderRadius: "10px",
    animation: "rise .3s cubic-bezier(.2,.7,.2,1) backwards",
  },
  "& .cp-row:hover": { background: "#F5F5F5" },
  "& .cp-prompt": {
    fontSize: "15px",
    lineHeight: 1.45,
    color: "var(--ink)",
    wordBreak: "break-word",
    display: "-webkit-box",
    WebkitLineClamp: 3,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
  },
  "& .cp-meta": { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px", marginTop: "6px" },
  "& .op-time": { font: "500 11.5px var(--mono)", color: "var(--muted)", fontVariantNumeric: "tabular-nums" },
  "& .cp-note": {
    marginTop: "8px",
    fontFamily: "var(--mono)",
    fontSize: "12px",
    lineHeight: 1.7,
    color: "var(--ink-2)",
    background: "var(--canvas)",
    border: "1px solid var(--border-soft)",
    borderRadius: "10px",
    padding: "10px 12px",
    whiteSpace: "pre-wrap",
    wordBreak: "break-word",
  },
  "& .cp-side": { display: "flex", alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap", gap: "8px" },
  "& .op-cancel": {
    font: "500 12px/1 var(--sans)",
    color: "var(--muted)",
    background: "transparent",
    border: "1px solid var(--border)",
    borderRadius: "999px",
    padding: "8px 12px",
    cursor: "pointer",
    transition: "color .15s ease,border-color .15s ease",
  },
  "& .op-cancel:hover": { color: "var(--rose)", borderColor: "var(--rose)" },
  "& .op-cancel:disabled": { opacity: ".5", cursor: "progress" },
  "& .cp-approval-label": { flex: "1 1 100%", color: "var(--amber)", fontSize: "12px" },
  "@media (max-width:640px)": {
    padding: "8vh 10px 10px",
    "& .cp-row": { gridTemplateColumns: "minmax(0,1fr)" },
    "& .cp-side": { justifyContent: "flex-start" },
  },
})


export const Console = clientEntry(import.meta.url, function Console(handle: Handle) {
  let items: OpItem[] = []
  let loaded = false
  let hint = ""
  let hintIsError = false
  let mode: Mode = "chat"
  let chatDraft = ""
  let taskDraft = ""
  let messages: ChatMsg[] = []
  let chatBusy = false
  let busy = false
  let preview: PreviewData | undefined
  let previewPrompt = ""
  // Where the plan card is shown: right in the chat when the chat proposed the task, in the Task tab otherwise.
  let previewOrigin: "chat" | "task" = "task"
  let input: HTMLInputElement | undefined
  let codeInput: HTMLInputElement | undefined
  let listEl: HTMLElement | undefined
  let polling = false
  let pausedUntil = 0
  let isOpen = false
  let opening = false
  let panel: HTMLElement | undefined
  let returnTo: HTMLElement | null = null
  let discord: DiscordStatus = { connected: false, configured: true }
  let discordLoaded = false
  let discordFailed = false
  // The signed-in user's plan, captured from the session check when the Console opens. The local
  // template tier needs it for plan-aware replies; until it is known the server path answers instead.
  let userPlan: string | null = null
  let codeDraft = ""
  let codeError = ""
  let linking = false
  const cancelling = new Set<string>()
  const polledAt = new Map<string, number>()
  const refresh = () => handle.update()
  const draft = () => (mode === "chat" ? chatDraft : taskDraft)
  // The task input and the code input replace each other, so a saved reference can be a removed node.
  const focusInput = () => {
    if (input?.isConnected) input.focus()
    else if (codeInput?.isConnected) codeInput.focus()
  }
  const say = (message = "", isError = false) => {
    hint = message
    hintIsError = isError
  }
  const setDraft = (value: string) => {
    if (mode === "chat") chatDraft = value
    else taskDraft = value
    if (input?.isConnected) input.value = value
  }
  const save = () =>
    store.save(
      STORE_KEY,
      items.map(({ approval: _approval, approvalPending: _pending, ...item }) => item),
      MAX_ITEMS,
    )
  const saveChat = () => store.save(CHAT_KEY, messages, MAX_CHAT_ITEMS)
  const patch = (id: string, change: Partial<OpItem>) => {
    items = items.map((item) => (item.id === id ? { ...item, ...change } : item))
  }
  const networkError = () => {
    if (!handle.signal.aborted) say("Network error. Please try again.", true)
  }
  const scrollDown = () =>
    handle.queueTask(() => {
      if (listEl) listEl.scrollTop = listEl.scrollHeight
    })
  const pushAssistant = (text: string, started = false) => {
    messages = [...messages, { role: "assistant" as const, text, started }].slice(-MAX_CHAT_ITEMS)
    saveChat()
  }

  const setMode = (next: Mode) => {
    if (mode === next) return
    mode = next
    try {
      localStorage.setItem(MODE_KEY, next)
    } catch {}
    say("")
    if (input?.isConnected) input.value = draft()
    refresh()
    if (next === "chat") scrollDown()
    setTimeout(focusInput, 30)
  }

  const loadDiscord = async () => {
    try {
      const r = await api<DiscordStatus>("/api/controller/discord", { signal: handle.signal })
      if (r.ok) {
        discord = { ...r.data, connected: Boolean(r.data.connected), configured: r.data.configured !== false }
        discordFailed = false
      } else {
        discordFailed = true
      }
    } catch {
      discordFailed = !handle.signal.aborted
    } finally {
      discordLoaded = true
      if (!handle.signal.aborted) refresh()
    }
  }

  // The Console is an overlay on whatever page the person is on. It stays mounted while closed,
  // so requests keep being tracked and the latest status is there when it opens again.
  const open = () => {
    if (isOpen || opening) return
    opening = true
    // The agent API needs an account. Send logged-out visitors to sign in first.
    fetch("/api/auth/get-session", { credentials: "same-origin", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : undefined))
      .then((data) => {
        opening = false
        // Only a definitive "no session" response redirects; errors fall through
        // and the API's own 401 handling takes over.
        if (data === null) {
          window.location.assign("/login?next=" + encodeURIComponent(CONSOLE_PATH))
          return
        }
        isOpen = true
        const plan = (data as { user?: { plan?: unknown } } | undefined)?.user?.plan
        userPlan = typeof plan === "string" ? plan : null
        returnTo = document.activeElement instanceof HTMLElement ? document.activeElement : null
        document.documentElement.style.overflow = "hidden"
        refresh()
        scrollDown()
        loadDiscord()
        // A signed-in user with idle time is exactly who the local model download is for.
        warmLocalChat()
        setTimeout(focusInput, 30)
      })
      .catch(() => {
        opening = false
      })
  }

  const close = () => {
    if (!isOpen) return
    isOpen = false
    document.documentElement.style.overflow = ""
    refresh()
    if (returnTo?.isConnected) returnTo.focus()
    returnTo = null
  }

  // Returns null on success, otherwise the text to show the person (an error or a clarifying question).
  const previewGoal = async (prompt: string, origin: "task" | "chat"): Promise<string | null> => {
    busy = true
    if (origin === "task") say("Preparing a preview…")
    refresh()
    let problem: string | null = null
    try {
      const r = await api<PreviewData>("/api/controller/agent/preview", {
        body: { prompt },
        timeout: SLOW_API_MS,
        signal: handle.signal,
      })
      if (!r.ok) {
        problem = reason(r, "Could not generate a preview.")
      } else if (origin === "chat" && (r.data.incomplete || !r.data.complete || !r.data.agent_plan)) {
        problem = r.data.question || "I need a bit more detail before I can queue that."
      } else {
        preview = r.data
        previewPrompt = prompt
        previewOrigin = origin
      }
      if (origin === "task") say(problem && !r.ok ? problem : "", Boolean(problem && !r.ok))
    } catch {
      problem = "Network error. Please try again."
      if (origin === "task") networkError()
    } finally {
      busy = false
      if (!handle.signal.aborted) {
        refresh()
        if (origin === "task" && !preview) focusInput()
      }
    }
    return problem
  }

  const clearPreview = () => {
    preview = undefined
    previewPrompt = ""
    refresh()
    focusInput()
  }

  const editPreview = () => {
    const prompt = previewPrompt
    const question = preview?.question
    preview = undefined
    previewPrompt = ""
    setDraft(prompt)
    say(question || "Edit the request and try again.")
    refresh()
    focusInput()
  }

  const executePlan = async () => {
    if (!preview) return
    const data = preview
    const prompt = previewPrompt
    const fromChat = previewOrigin === "chat"
    if (data.incomplete || !data.complete || !data.agent_plan) {
      editPreview()
      return
    }

    preview = undefined
    previewPrompt = ""
    busy = true
    say("Starting the agent…")
    refresh()
    try {
      const r = await api<{ command_id?: string; status?: string }>("/api/controller/agent/execute", {
        body: { agent_plan: data.agent_plan },
        timeout: SLOW_API_MS,
        signal: handle.signal,
      })
      const id = r.data.command_id
      if (!r.ok || !id) {
        say(reason(r, "Could not start that request."), true)
        preview = data // keep the plan on screen so it can be retried
        previewPrompt = prompt
        return
      }
      items = [
        ...items,
        { id, prompt, ts: Date.now(), status: r.data.status || "processing", note: "" },
      ].slice(-MAX_ITEMS)
      save()
      if (fromChat) pushAssistant("Started. Progress and approvals are in the Task tab.", true)
      else setDraft("")
      say(fromChat ? "" : "Request started.")
      if (fromChat) scrollDown()
    } catch {
      networkError()
      preview = data
      previewPrompt = prompt
    } finally {
      busy = false
      if (!handle.signal.aborted) {
        refresh()
        focusInput()
      }
    }
  }

  // Context the on-device planner needs: whether Discord is linked and which plan the person is on.
  const localPlanContext = () => ({
    discord: discord.connected ? `connected (${discord.guild?.name ?? "Discord server"})` : "not connected",
    discordConnected: discord.connected,
    // Only a live trial gets the unrestricted toolset; anything else (free, no plan, still loading)
    // plans conservatively — the server re-checks the real plan before anything runs.
    plan: (userPlan === "trial" ? "full" : "free") as "free" | "full",
  })

  // A plan the on-device model wrote becomes the same preview card the server endpoint produces; the
  // server re-validates every step, resolves Discord names to IDs and honours the plan's own
  // answer/todos/scratchpad before the run starts.
  const localPreview = (
    plan: { summary: string; steps: { tool: string; label: string; arguments: Record<string, unknown> }[]; answer?: string; todos?: unknown; scratchpad?: string },
    prompt: string,
  ): PreviewData => ({
    complete: true,
    summary: plan.summary,
    agent_plan: {
      type: "plan",
      prompt,
      summary: plan.summary,
      steps: plan.steps,
      ...(plan.answer ? { answer: plan.answer } : {}),
      ...(plan.todos ? { todos: plan.todos } : {}),
      ...(plan.scratchpad ? { scratchpad: plan.scratchpad } : {}),
    },
    answered_by: "this device",
  })

  // Task tab submit: the on-device planner gets first shot — free and no server round-trip. Its plan or
  // clarifying answer becomes the preview card directly; anything it can't handle falls through to the
  // server preview (fastlane → model) exactly as before.
  const taskPreview = async (text: string) => {
    busy = true
    say("Planning…")
    refresh()
    const local = await localPlanReply(text, [], localPlanContext())
    if (!local) {
      busy = false
      previewGoal(text, "task")
      return
    }
    busy = false
    if (local.type === "plan") {
      preview = localPreview(local, text)
    } else {
      preview = { incomplete: true, question: local.answer }
    }
    previewPrompt = text
    previewOrigin = "task"
    say("")
    refresh()
    focusInput()
  }

  const sendChat = async (text: string) => {
    const history = messages.slice(-8).map(({ role, text: t }) => ({ role, text: t }))
    messages = [...messages, { role: "user" as const, text }].slice(-MAX_CHAT_ITEMS)
    saveChat()
    setDraft("")
    say("")
    chatBusy = true
    refresh()
    scrollDown()
    // A message that never got an answer goes back into the box, so it can be sent again without retyping.
    const unsend = () => {
      messages = messages.slice(0, -1)
      saveChat()
      chatDraft = text
      if (mode === "chat" && input?.isConnected) input.value = text
    }
    try {
      // Tier 1: the deterministic template layer, same one the server runs first — instant and free.
      // It needs the live Discord/plan context, so it only answers once both are known.
      if (discordLoaded && userPlan !== null) {
        const canned = chatReply(text, {
          discord: discord.connected ? `connected (${discord.guild?.name ?? "Discord server"})` : "not connected",
          plan: userPlan === "trial" ? "Trial" : userPlan === "free" ? "Free" : "none",
        })
        if (canned) {
          pushAssistant(canned)
          return
        }
      }
      // Tier 2: the on-device model — it answers casual chat AND writes task plans the server runs after
      // approval. A plan becomes the same card the server preview produces; its chat answers pass the same
      // sanity filter. Anything it can't handle falls through to the chat model, then the server.
      const localPlan = await localPlanReply(text, history, localPlanContext())
      if (localPlan?.type === "plan") {
        if (preview) {
          pushAssistant("There's already a task waiting in the Task tab. Run or cancel it, then ask me again.")
        } else {
          preview = localPreview(localPlan, text)
          previewPrompt = text
          previewOrigin = "chat"
          pushAssistant(localPlan.summary)
        }
        return
      }
      if (localPlan?.type === "answer") {
        pushAssistant(localPlan.answer)
        return
      }
      const local = await localChatReply(text, history)
      if (local) {
        pushAssistant(local)
        return
      }
      const r = await api<{ reply?: string; task?: string | null }>("/api/controller/chat", {
        body: { message: text, history },
        timeout: SLOW_API_MS,
        signal: handle.signal,
      })
      if (!r.ok || !r.data.reply) {
        say(reason(r, "Could not get a reply."), true)
        unsend()
      } else if (r.data.task) {
        // The chat never runs anything itself: a task goes to the Task tab as a plan the person reviews and runs.
        if (preview) {
          pushAssistant("There's already a task waiting in the Task tab. Run or cancel it, then ask me again.")
        } else {
          const problem = await previewGoal(r.data.task, "chat")
          if (problem) pushAssistant(problem)
          else pushAssistant(r.data.reply) // the plan card appears right under this reply
        }
      } else {
        pushAssistant(r.data.reply)
      }
    } catch {
      networkError()
      if (!handle.signal.aborted) unsend()
    } finally {
      chatBusy = false
      if (!handle.signal.aborted) {
        refresh()
        scrollDown()
        focusInput()
      }
    }
  }

  const submit = (event: SubmitEvent) => {
    event.preventDefault()
    const text = draft().trim()
    if (!text) return
    if (mode === "chat") {
      if (!chatBusy) sendChat(text)
    } else if (!busy && !preview) {
      void taskPreview(text)
    }
  }

  const linkServer = async () => {
    if (linking) return
    const code = codeDraft.replace(/[^A-Za-z]/g, "").toUpperCase()
    if (code.length !== 6) {
      codeError = "Enter the 6-letter code from /link, like DGF-GFJ."
      refresh()
      return
    }
    linking = true
    codeError = ""
    refresh()
    try {
      const r = await api<{ connected?: boolean; guild?: { id: string; name: string } }>("/api/controller/discord/link", {
        body: { code },
        signal: handle.signal,
      })
      if (!r.ok) {
        codeError = reason(r, "Could not link that code.")
      } else {
        discord = { ...discord, connected: true, guild: r.data.guild ?? null }
        codeDraft = ""
        say("")
      }
    } catch {
      codeError = "Network error. Please try again."
    } finally {
      linking = false
      if (!handle.signal.aborted) {
        refresh()
        if (discord.connected) setTimeout(focusInput, 30)
      }
    }
  }

  const unlinkServer = async () => {
    if (!window.confirm("Disconnect this server? Tasks will lose access to it until you link it again.")) return
    try {
      const r = await api("/api/controller/discord/unlink", { method: "POST", body: {}, signal: handle.signal })
      if (!r.ok) {
        say(reason(r, "Could not disconnect."), true)
      } else {
        discord = { ...discord, connected: false, guild: null }
        say("")
      }
    } catch {
      networkError()
    }
    refresh()
  }

  const approveOp = async (item: OpItem, approved: boolean) => {
    if (!item.approval || item.approvalPending) return
    patch(item.id, { approvalPending: true })
    refresh()
    try {
      const r = await api("/api/controller/agent/approve/" + encodeURIComponent(item.id), {
        method: "POST",
        body: { approval_token: item.approval.approval_token, approved },
        signal: handle.signal,
      })
      if (!r.ok) {
        say(reason(r, "Could not submit that decision."), true)
        patch(item.id, { approvalPending: false })
      } else {
        patch(item.id, { status: "processing", approval: undefined, approvalPending: false })
        say("")
      }
      save()
    } catch {
      networkError()
      patch(item.id, { approvalPending: false })
    }
    refresh()
  }

  const cancelOp = async (item: OpItem) => {
    cancelling.add(item.id)
    refresh()
    try {
      const r = await api("/api/controller/agent/cancel/" + encodeURIComponent(item.id), { method: "POST", signal: handle.signal })
      if (r.ok) {
        patch(item.id, { status: "cancelled", note: "" })
        save()
      } else {
        say(reason(r, "Could not cancel."), true)
      }
    } catch {
      networkError()
    }
    cancelling.delete(item.id)
    refresh()
  }

  const poll = async () => {
    if (polling || Date.now() < pausedUntil) return
    polling = true
    const now = Date.now()
    const due = items.filter((item) => !FINAL.has(item.status) && now - (polledAt.get(item.id) ?? 0) >= pollDelay(item, now))
    try {
      await Promise.all(
        due.map(async (item) => {
          polledAt.set(item.id, now)
          if (now - item.ts > GIVE_UP_MS) return patch(item.id, { status: "stalled" })
          try {
            const r = await api<{
              status?: string
              error?: string
              result?: string
              approval?: { approval_token?: string; label?: string; tool?: string }
            }>("/api/controller/agent/status/" + encodeURIComponent(item.id), { signal: handle.signal })
            if (r.status === 401) {
              pausedUntil = Date.now() + SESSION_RETRY_MS
              return say(reason(r, ""), true)
            }
            if (r.status === 404) return patch(item.id, { status: "unknown", note: "" })
            if (!r.ok || !r.data.status) return
            const note = r.data.error || r.data.result || ""
            const approval =
              r.data.status === "awaiting_approval" && typeof r.data.approval?.approval_token === "string"
                ? {
                    approval_token: r.data.approval.approval_token,
                    label: r.data.approval.label,
                    tool: r.data.approval.tool,
                  }
                : undefined
            if (
              r.data.status !== item.status ||
              note !== item.note ||
              approval?.approval_token !== item.approval?.approval_token
            ) {
              patch(item.id, {
                status: r.data.status,
                note,
                approval,
                approvalPending: false,
              })
            }
          } catch {}
        }),
      )
    } finally {
      polling = false
    }
    if (due.length && !handle.signal.aborted) {
      save()
      refresh()
    }
  }

  handle.queueTask(() => {
    items = store.load<OpItem>(STORE_KEY).filter((item) => item && typeof item.id === "string" && typeof item.prompt === "string")
    messages = store
      .load<ChatMsg>(CHAT_KEY)
      .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.text === "string")
      .map((m) => ({ role: m.role, text: m.text }))
    try {
      if (localStorage.getItem(MODE_KEY) === "task") mode = "task"
    } catch {}
    loaded = true
    refresh()

    const tick = setInterval(() => {
      if (!document.hidden) poll()
    }, POLL_MS)
    handle.signal.addEventListener("abort", () => {
      clearInterval(tick)
      document.documentElement.style.overflow = ""
    })

    // Every "Open Console" link opens the overlay. Capture phase, so it wins over any link handling.
    document.addEventListener(
      "click",
      (event) => {
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        if (!(event.target instanceof Element) || !event.target.closest("[data-open-console]")) return
        event.preventDefault()
        event.stopImmediatePropagation()
        open()
      },
      { capture: true, signal: handle.signal },
    )

    document.addEventListener(
      "keydown",
      (event) => {
        if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === "k") {
          event.preventDefault()
          if (isOpen) close()
          else open()
          return
        }
        if (event.key === "Escape") {
          if (isOpen) close()
          return
        }
        if (event.key === "Tab" && isOpen && panel) {
          const nodes = [...panel.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), [href]")]
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          if (!first || !last) return
          const active = document.activeElement
          if (!panel.contains(active) || (event.shiftKey && active === first)) {
            event.preventDefault()
            ;(event.shiftKey ? last : first).focus()
          } else if (!event.shiftKey && active === last) {
            event.preventDefault()
            first.focus()
          }
        }
      },
      { signal: handle.signal },
    )

    poll()

    // Arriving at the Console's address (after signing in or finishing the walkthrough) opens it right away.
    if (new URLSearchParams(window.location.search).has("console")) open()
  })

  const rows = () =>
    [...items].reverse().map((item) => (
      <article key={item.id} class="cp-row">
        <div>
          <div class="cp-prompt">{item.prompt}</div>
          <div class="cp-meta">
            <time class="op-time" datetime={new Date(item.ts).toISOString()}>
              {stamp(item.ts)}
            </time>
          </div>
          {item.note ? <div class="cp-note">{item.note}</div> : null}
        </div>
        <div class="cp-side">
          <span class={"badge s-" + (item.status === "running" ? "processing" : item.status)}>
            <i />
            {LABELS[item.status] || item.status}
          </span>
          {item.status === "processing" || item.status === "awaiting_approval" ? (
            <button
              class="op-cancel"
              type="button"
              disabled={cancelling.has(item.id)}
              title="Cancel this request. Steps that already ran are not undone."
              mix={on("click", () => cancelOp(item))}
            >
              Cancel
            </button>
          ) : null}
          {item.status === "awaiting_approval" && item.approval ? (
            <>
              <span class="cp-approval-label">
                {item.approval.label || item.approval.tool || "An action needs your approval"}
              </span>
              <button
                class="op-cancel"
                type="button"
                disabled={item.approvalPending}
                mix={on("click", () => approveOp(item, false))}
              >
                Reject
              </button>
              <button
                class="op-cancel op-approve"
                type="button"
                disabled={item.approvalPending}
                mix={on("click", () => approveOp(item, true))}
              >
                Approve
              </button>
            </>
          ) : null}
        </div>
      </article>
    ))

  const previewView = (data: PreviewData) => {
    const incomplete = data.incomplete || !data.complete || !data.agent_plan
    return (
      <div class="cp-preview">
        <h3 class="cp-label">
          Summary
          {data.answered_by ? <small class="cp-answered-by">{` · ${data.answered_by}`}</small> : null}
        </h3>
        {incomplete ? <p class="cp-preview-question">{data.question || "Can you clarify your request?"}</p> : null}
        {data.summary ? <p class="cp-preview-summary">{data.summary}</p> : null}
        <div class="cp-preview-actions">
          <button class="cp-preview-btn" type="button" mix={on("click", clearPreview)}>
            Cancel
          </button>
          {incomplete ? (
            <button class="cp-preview-btn cp-preview-run" type="button" mix={on("click", editPreview)}>
              Edit request
            </button>
          ) : (
            <>
              <button class="cp-preview-btn" type="button" mix={on("click", editPreview)}>
                Edit request
              </button>
              <button class="cp-preview-btn cp-preview-run" type="button" disabled={busy} mix={on("click", executePlan)}>
                Run
              </button>
            </>
          )}
        </div>
      </div>
    )
  }

  // Starting points for an empty list. Picking one only fills the box; nothing is sent until the person sends it.
  const emptyView = (title: string, ideas: string[]) => (
    <div class="cp-empty">
      <p class="cp-empty-title">{title}</p>
      <div class="cp-ideas">
        {ideas.map((idea) => (
          <button
            key={idea}
            class="cp-idea"
            type="button"
            mix={on("click", () => {
              setDraft(idea)
              refresh()
              focusInput()
            })}
          >
            {idea}
          </button>
        ))}
      </div>
    </div>
  )

  const chatView = () =>
    messages.length || chatBusy || (preview && previewOrigin === "chat") ? (
      <div class="cp-chat">
        {messages.map((m, index) => (
          <div key={index} class={m.role === "user" ? "cp-msg user" : "cp-msg bot"}>
            {m.text}
            {m.started ? (
              <div>
                <span class="cp-started">
                  Task started
                  <button type="button" mix={on("click", () => setMode("task"))}>
                    View
                  </button>
                </span>
              </div>
            ) : null}
          </div>
        ))}
        {preview && previewOrigin === "chat" ? previewView(preview) : null}
        {chatBusy ? <div class="cp-msg bot typing">…</div> : null}
      </div>
    ) : (
      emptyView("What should we do in your server?", [
        "What can you do?",
        "List the channels in my server",
        "Create a text channel called news",
      ])
    )

  const connectView = () => (
    <div class="cp-connect">
      <h3>Connect your Discord server</h3>
      {discord.configured ? (
        <>
          <p>
            Run <code>/link</code> in your server and enter the code the bot gives you.
          </p>
          <form
            class="cp-code-form"
            autoComplete="off"
            mix={on("submit", (event) => {
              event.preventDefault()
              linkServer()
            })}
          >
            <input
              class="cp-code"
              type="text"
              placeholder="ABC-DEF"
              maxLength={7}
              aria-label="Link code"
              disabled={linking}
              mix={[
                on("input", (event) => {
                  const letters = event.currentTarget.value.replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 6)
                  const formatted = letters.length > 3 ? letters.slice(0, 3) + "-" + letters.slice(3) : letters
                  event.currentTarget.value = formatted
                  codeDraft = formatted
                  if (codeError) {
                    codeError = ""
                    refresh()
                  }
                }),
                ref((node) => {
                  codeInput = node
                  node.spellcheck = false
                }),
              ]}
            />
            <button class="cp-code-go" type="submit" disabled={linking}>
              {linking ? "Connecting…" : "Connect"}
            </button>
          </form>
          {codeError ? (
            <p class="cp-code-err" role="alert">
              {codeError}
            </p>
          ) : null}
          {discord.invite_url ? (
            <p class="cp-sub">
              Bot not in your server yet?{" "}
              <a href={discord.invite_url} target="_blank" rel="noopener noreferrer">
                Add it
              </a>
            </p>
          ) : null}
        </>
      ) : (
        <p>Server linking isn't set up on this deployment yet.</p>
      )}
    </div>
  )

  const taskView = () => {
    if (preview) return previewView(preview)
    if (!discordLoaded) return <p class="cp-empty">Loading…</p>
    if (discordFailed) {
      return (
        <div class="cp-connect">
          <h3>Couldn't load your server</h3>
          <p>Check your connection and try again.</p>
          <form class="cp-code-form" mix={on("submit", (event) => { event.preventDefault(); discordFailed = false; discordLoaded = false; refresh(); loadDiscord() })}>
            <button class="cp-code-go" type="submit" style={{ padding: "11px 18px" }}>Retry</button>
          </form>
        </div>
      )
    }
    return (
      <>
        {discord.connected ? (
          <div class="cp-server">
            <i class="cp-dot" aria-hidden="true" />
            <span>Connected to</span>
            <b>{discord.guild?.name || "your server"}</b>
            <button type="button" mix={on("click", unlinkServer)}>
              Disconnect
            </button>
          </div>
        ) : (
          connectView()
        )}
        {loaded && items.length > 0 ? (
          <>
            <p class="cp-label">Recent</p>
            {rows()}
          </>
        ) : (
          // Before a server is linked there is nothing a suggestion could act on.
          discord.connected ? (
            emptyView("No tasks yet. Try one of these.", ["List the channels in my server", "Create a text channel called news"])
          ) : (
            <p class="cp-empty">No tasks yet.</p>
          )
        )}
      </>
    )
  }

  return () => {
    const needsAttention = items.some((item) => item.status === "awaiting_approval")
    const showInput = mode === "chat" || discordLoaded
    const inputDisabled = mode === "chat" ? chatBusy : busy || Boolean(preview)
    const value = draft().trim()
    return (
      <>
        <div
          class={isOpen ? "cp open" : "cp"}
          aria-hidden={isOpen ? undefined : "true"}
          mix={[
            paletteStyle,
            on("click", (event) => {
              if (event.target === event.currentTarget) close()
            }),
          ]}
        >
          <div
            class="cp-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Console"
            mix={ref((node) => {
              panel = node
            })}
          >
            <div class="cp-top">
              <div class="cp-tabs" role="tablist" aria-label="Console mode">
                <button
                  class="cp-tab"
                  type="button"
                  role="tab"
                  aria-selected={mode === "chat" ? "true" : "false"}
                  mix={on("click", () => setMode("chat"))}
                >
                  Chat
                </button>
                <button
                  class="cp-tab"
                  type="button"
                  role="tab"
                  aria-selected={mode === "task" ? "true" : "false"}
                  mix={on("click", () => setMode("task"))}
                >
                  Task
                  {needsAttention && mode !== "task" ? <i class="cp-dot" aria-label="Needs attention" /> : null}
                </button>
              </div>
              <div class="cp-keys">
                <a class="cp-esc" href="/settings" mix={on("click", close)}>
                  Settings
                </a>
                <button class="cp-esc" type="button" aria-label="Close console" title="Close (Esc)" mix={on("click", close)}>
                  Esc
                </button>
              </div>
            </div>
            {showInput ? (
              <form
                class={value ? "cp-head ready" : "cp-head"}
                autoComplete="off"
                mix={on("submit", (event) => submit(event))}
              >
                <input
                  class="cp-input"
                  type="text"
                  maxLength={2000}
                  placeholder={mode === "chat" ? "Message Controller…" : "Describe a task…"}
                  aria-label={mode === "chat" ? "Message" : "Task"}
                  disabled={inputDisabled}
                  mix={[
                    on("input", (event) => {
                      if (mode === "chat") chatDraft = event.currentTarget.value
                      else taskDraft = event.currentTarget.value
                      refresh()
                    }),
                    ref((node) => {
                      input = node
                      node.value = draft()
                    }),
                  ]}
                />
                <div class="cp-keys">
                  <button
                    class="cp-go"
                    type="submit"
                    aria-label={mode === "chat" ? "Send message" : "Preview task"}
                    title={mode === "chat" ? "Send" : "Preview task"}
                    disabled={inputDisabled}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M12 19V5" />
                      <path d="M5 12l7-7 7 7" />
                    </svg>
                  </button>
                </div>
              </form>
            ) : null}
            <p class={hint ? (hintIsError ? "cp-hint on err" : "cp-hint on") : "cp-hint"} role="status">
              {hint}
            </p>
            <section
              class="cp-list"
              aria-live="polite"
              aria-label={mode === "chat" ? "Conversation" : "Tasks"}
              mix={ref((node) => {
                listEl = node
              })}
            >
              {mode === "chat" ? chatView() : taskView()}
            </section>
          </div>
        </div>
      </>
    )
  }
})
