// The browser chat tier: a small local model (LFM2.5-1.2B, ONNX/WebGPU via transformers.js) answers the
// casual conversation the template layer cannot predict — no server call, no cost, no data leaving the
// device. It is strictly a chat tier: the system prompt forbids claiming or performing actions, anything
// that smells like a task request falls through to the server path, and every reply passes a sanity filter
// before it is shown. If the model is unavailable, still downloading, or produces anything odd, this module
// returns null and the normal server path handles the message exactly as before.
//
// transformers.js is loaded from the CDN at runtime, not bundled: its onnxruntime-web dependency ships a
// CommonJS build that the Remix asset compiler (ESM-only) rejects. The indirect import keeps the specifier
// invisible to the bundler; the site's CSP has no script-src so this is allowed.

const TJS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";
const MODEL_ID = "LiquidAI/LFM2.5-1.2B-Instruct-ONNX";
const MAX_REPLY_CHARS = 600;
const MAX_NEW_TOKENS = 140;
const MAX_HISTORY = 6;

// Compact product facts for the system prompt — distilled from app/lib/knowledge.ts. Keep in sync when
// plans or flows change; the full facts stay server-side for the main model.
const PRODUCT_FACTS =
  "Controller is agentic automation for Discord servers. Users open the Console (Ctrl+K) with Chat and Task modes. " +
  "Chat talks; Task does real work: connect a server via /link in Discord (needs Manage Server, gives a 6-letter code), " +
  "describe a task, review the plan, press Run. Plans: Trial = everything for 30 days, once per account, includes a " +
  "headless browser. Free = core Discord tools plus a restricted sandbox shell (30s commands, limited network), " +
  "10 runs per day, no browser. Risky steps (deleting channels/roles, kick/ban, HTTP requests) pause for user " +
  "approval. No payment; switch plans at /plan. Not affiliated with Discord Inc.";

const SYSTEM_PROMPT = `You are Controller, a casual assistant that automates Discord servers, chatting with a user in a console overlay. Keep replies short, human, lowercase-ish, no markdown, no headers.

You can ONLY chat. You cannot perform actions yourself: no creating channels, banning members, sending messages, running commands, or browsing. If the user asks you to do something, say you can't do it in chat and that real tasks go in the Task tab, where they review a plan and approve risky steps first. Never claim you did, are doing, or will do anything. If you are not sure what they mean, ask one short question.

Product facts: ${PRODUCT_FACTS}`;

export type LocalChatState = "off" | "loading" | "ready" | "failed";

interface TransformersModule {
  pipeline(
    task: string,
    model: string,
    options: Record<string, unknown>,
  ): Promise<(messages: unknown, options?: Record<string, unknown>) => Promise<unknown>>;
  env: { allowLocalModels: boolean };
}

function importTransformers(): Promise<TransformersModule> {
  const importer = new Function("u", "return import(u)") as (u: string) => Promise<TransformersModule>;
  return importer(TJS_URL);
}

let state: LocalChatState = "off";
let generator: ((messages: unknown, options?: Record<string, unknown>) => Promise<unknown>) | null = null;

// Whether this device can plausibly run the model: WebGPU, enough memory, and a connection that is not
// metered or very slow. The model is ~700MB — verified to load and generate on an 8GB Iris Xe laptop.
// Anything uncertain answers false — the server path is always the fallback.
export function localChatCapable(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & {
    gpu?: unknown;
    deviceMemory?: number;
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  if (!nav.gpu) return false;
  if ((nav.deviceMemory ?? 8) < 8) return false;
  const conn = nav.connection;
  if (conn?.saveData) return false;
  if (conn?.effectiveType === "slow-2g" || conn?.effectiveType === "2g") return false;
  return true;
}

export function localChatState(): LocalChatState {
  return state;
}

// Starts downloading the model in the background. Safe to call repeatedly; only the first call does work.
// Call it when a signed-in user has some idle time (the Console opening is a good moment) — the download
// (~700MB) then finishes long before they actually need a reply.
export function warmLocalChat(): void {
  if (state !== "off" || !localChatCapable()) return;
  state = "loading";
  void (async () => {
    try {
      const { env, pipeline } = await importTransformers();
      env.allowLocalModels = false;
      generator = await pipeline("text-generation", MODEL_ID, {
        dtype: "q4f16",
        device: "webgpu",
      });
      state = "ready";
    } catch (error) {
      state = "failed";
      console.warn("[local-chat] model unavailable:", error);
    }
  })();
}

// Last line of defense before a generated reply is shown: it must look like a short chat message, not a
// tool call, a code dump, a repetition loop, or a promise to take an action (which only the server can do).
export function acceptableLocalReply(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > MAX_REPLY_CHARS) return false;
  if (/^```|\{\s*"type"|"arguments"\s*:|"call"\s*:/.test(t)) return false;
  if (/\b(?:i'?ll|i will|let me|going to|on it)\b[^.\n]{0,80}\b(?:ban|kick|delet|creat|send|post|remov|add|run|execut|brows|search)/i.test(t)) {
    return false;
  }
  const words = t.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length > 24) {
    const seen = new Set<string>();
    for (let i = 0; i + 5 <= words.length; i++) {
      const gram = words.slice(i, i + 5).join(" ");
      if (seen.has(gram)) return false;
      seen.add(gram);
    }
  }
  return true;
}

// Returns a reply only when the model is fully loaded and produces something sane; null in every other
// case so the caller falls through to the server path.
export async function localChatReply(
  message: string,
  history: { role: string; text: string }[],
): Promise<string | null> {
  if (state !== "ready" || !generator) return null;
  try {
    const messages = [
      { role: "system", content: SYSTEM_PROMPT },
      ...history.slice(-MAX_HISTORY).map((m) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.text.slice(0, 1200),
      })),
      { role: "user", content: message },
    ];
    const out = (await generator(messages, {
      max_new_tokens: MAX_NEW_TOKENS,
      do_sample: true,
      temperature: 0.7,
    })) as { generated_text?: unknown }[] | undefined;
    const generated = out?.[0]?.generated_text;
    // For chat inputs the pipeline returns the full conversation as message objects — take the last one.
    let reply: string;
    if (Array.isArray(generated)) {
      const last = generated.at(-1) as { content?: unknown } | undefined;
      reply = typeof last?.content === "string" ? last.content : "";
    } else if (typeof generated === "string") {
      reply = generated;
    } else {
      return null;
    }
    const clean = reply.trim();
    return acceptableLocalReply(clean) ? clean : null;
  } catch (error) {
    console.warn("[local-chat] generation failed:", error);
    return null;
  }
}
