// Client for the self-hosted agent models on Modal (LFM behind
// llama-server's OpenAI-compatible /v1/chat/completions). This is the only
// agent backend: a cold start, timeout, or malformed response fails the
// call — callers must handle the error, there is no second provider.
//
// MODAL_LLM_URL        — main model (1.7B generalist), temperature 0.7
// SPECIALIST_LLM_URL   — optional Discord specialist (350M), temperature 0.2;
//                        only consulted when the gate (app/lib/gate.ts) says
//                        the prompt is Discord-domain
// MODAL_LLM_JSON_MODE  — "off" disables response_format json_object (escape
//                        hatch for llama-server builds that reject it)

const endpoint = () => (process.env.MODAL_LLM_URL ?? "").replace(/\/+$/, "")
const specialistEndpoint = () => (process.env.SPECIALIST_LLM_URL ?? "").replace(/\/+$/, "")
const timeoutMs = () => Number(process.env.MODAL_LLM_TIMEOUT_MS ?? 300_000)
const jsonMode = () => process.env.MODAL_LLM_JSON_MODE !== "off"

export function modalLlmEnabled() {
  return !!endpoint()
}

export function specialistLlmEnabled() {
  return !!specialistEndpoint()
}

async function chatCompletion(
  url: string,
  prompt: string,
  system: string,
  temperature: number,
): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: [
        { role: "system", content: system },
        { role: "user", content: prompt },
      ],
      temperature,
      max_tokens: 2048,
      ...(jsonMode() ? { response_format: { type: "json_object" } } : {}),
    }),
    signal: AbortSignal.timeout(timeoutMs()),
  })
  if (!res.ok) {
    throw new Error(`Modal LLM ${res.status}: ${(await res.text().catch(() => "")).slice(0, 300)}`)
  }
  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[]
  }
  const text = data.choices?.[0]?.message?.content?.trim() ?? ""
  if (!text) throw new Error("Modal LLM returned an empty response")
  // llama-server can wrap JSON in markdown fences despite the prompt.
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text)
  return JSON.parse((fenced ? fenced[1] : text).trim()) as unknown
}

export async function modalGenerateJson<T>(prompt: string, system: string): Promise<T> {
  return (await chatCompletion(endpoint(), prompt, system, 0.7)) as T
}

// Discord specialist: deterministic tool calls, one shot. Callers treat any
// failure or unusable output as "not mine" and fall back to the main chain.
export async function specialistGenerateJson<T>(prompt: string, system: string): Promise<T> {
  return (await chatCompletion(specialistEndpoint(), prompt, system, 0.2)) as T
}
