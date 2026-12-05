// The browser chat tier: a small local model (Ministral 3B, ONNX/WebGPU via transformers.js) answers the
// casual conversation the template layer cannot predict — no server call, no cost, no data leaving the
// device. It is strictly a chat tier: the system prompt forbids claiming or performing actions, anything
// that smells like a task request falls through to the server path, and every reply passes a sanity filter
// before it is shown. If the model is unavailable, still downloading, or produces anything odd, this module
// returns null and the normal server path handles the message exactly as before.
//
// The model is a vision-language checkpoint, but chat is text-only: we drive it through the tokenizer and
// `generate` directly and never load or send an image.

const MODEL_ID = "mistralai/Ministral-3-3B-Instruct-2512-ONNX";
const MAX_REPLY_CHARS = 600;
const MAX_NEW_TOKENS = 180;
const MAX_HISTORY = 6;

const SYSTEM_PROMPT = `You are Controller, a casual assistant that automates Discord servers, chatting with a user in a console overlay. Keep replies short and human — like a person texting, lowercase-ish, no markdown, no headers.

You can ONLY chat. You cannot perform actions yourself: no creating channels, banning members, sending messages, running commands, or browsing. If the user asks you to do something, say you can't do it in chat and that real tasks go in the Task tab, where they review a plan and approve risky steps first. Never claim you did, are doing, or will do anything. If you are not sure what they mean, ask one short question.`;

export type LocalChatState = "off" | "loading" | "ready" | "failed";

// The pieces we keep from transformers.js, typed loosely so a library upgrade can't break the build.
interface TokenizerLike {
  apply_chat_template(
    messages: { role: string; content: string }[],
    options: Record<string, unknown>,
  ): { input_ids: { dims: number[] }; attention_mask?: unknown };
  batch_decode(tokens: unknown, options?: Record<string, unknown>): string[];
}

interface ModelLike {
  generate(inputs: Record<string, unknown>): Promise<{ slice: (a: unknown, b: unknown) => unknown }>;
}

// transformers.js is loaded from the CDN at runtime, not bundled: its onnxruntime-web dependency ships a
// CommonJS build that the Remix asset compiler (ESM-only) rejects. The indirect import keeps the specifier
// invisible to the bundler; the site's CSP has no script-src so this is allowed.
const TJS_URL = "https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2";

interface TransformersModule {
  AutoModelForImageTextToText: {
    from_pretrained(id: string, options: Record<string, unknown>): Promise<unknown>;
  };
  AutoTokenizer: {
    from_pretrained(id: string): Promise<unknown>;
  };
  env: { allowLocalModels: boolean };
}

function importTransformers(): Promise<TransformersModule> {
  const importer = new Function("u", "return import(u)") as (u: string) => Promise<TransformersModule>;
  return importer(TJS_URL);
}

let state: LocalChatState = "off";
let tokenizer: TokenizerLike | null = null;
let model: ModelLike | null = null;

// Disabled pending a safe capability probe. Two findings from real-hardware testing:
//  - navigator.deviceMemory caps at 8, so it cannot distinguish 8GB from 32GB machines — there is no
//    reliable JS signal for "enough RAM" before the download starts.
//  - On an 8GB machine the model load OOM-killed the renderer outright (even a 1.7B model hit
//    std::bad_alloc in ONNX Runtime). A renderer OOM is not catchable — the user's whole tab dies.
// Until we can probe actual free memory or test on real 16GB+ hardware, the tier stays off and chat
// uses templates → server exactly as before. Flip this to re-enable once a probe exists.
const BROWSER_CHAT_ENABLED = false;

export function localChatCapable(): boolean {
  if (!BROWSER_CHAT_ENABLED) return false;
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & {
    gpu?: unknown;
    deviceMemory?: number;
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  if (!nav.gpu) return false;
  if ((nav.deviceMemory ?? 0) < 16) return false;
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
// (~2GB) then finishes long before they actually need a reply.
export function warmLocalChat(): void {
  if (state !== "off" || !localChatCapable()) return;
  state = "loading";
  void (async () => {
    try {
      const { AutoModelForImageTextToText, AutoTokenizer, env } = await importTransformers();
      env.allowLocalModels = false;
      const [tok, mdl] = await Promise.all([
        AutoTokenizer.from_pretrained(MODEL_ID),
        AutoModelForImageTextToText.from_pretrained(MODEL_ID, {
          device: "webgpu",
          dtype: { embed_tokens: "fp16", vision_encoder: "q4", decoder_model_merged: "q4f16" },
        }),
      ]);
      tokenizer = tok as unknown as TokenizerLike;
      model = mdl as unknown as ModelLike;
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
  if (state !== "ready" || !tokenizer || !model) return null;
  try {
    const messages = [
      { role: "system", content: SYSTEM_PROMPT },
      ...history.slice(-MAX_HISTORY).map((m) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.text.slice(0, 1200),
      })),
      { role: "user", content: message },
    ];
    const inputs = tokenizer.apply_chat_template(messages, {
      add_generation_prompt: true,
      return_dict: true,
    });
    const outputs = await model.generate({
      input_ids: inputs.input_ids,
      attention_mask: inputs.attention_mask,
      max_new_tokens: MAX_NEW_TOKENS,
      do_sample: true,
      temperature: 0.8,
    });
    const promptLength = inputs.input_ids.dims.at(-1) ?? 0;
    const fresh = outputs.slice(null, [promptLength, null]);
    const reply = tokenizer.batch_decode(fresh, { skip_special_tokens: true })[0]?.trim() ?? "";
    return acceptableLocalReply(reply) ? reply : null;
  } catch (error) {
    console.warn("[local-chat] generation failed:", error);
    return null;
  }
}
