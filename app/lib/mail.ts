// Transactional email via Maileroo (https://maileroo.com). Env: MAILEROO_API_KEY
// (a sending key from Domains → Sending Keys or an Application), MAILEROO_FROM
// ("Name <addr@domain>" — the domain MUST be verified in Maileroo). Both are
// REQUIRED: the server refuses to start without them (assertMailConfigured,
// called from server.ts), so email verification is always enforced.

const API = "https://smtp.maileroo.com/api/v2/emails"

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string)
}

export function mailConfigured() {
  return Boolean(process.env.MAILEROO_API_KEY?.trim() && process.env.MAILEROO_FROM?.trim())
}

// Called once at startup: crash early rather than run with verification and password reset silently broken.
export function assertMailConfigured() {
  const missing = ["MAILEROO_API_KEY", "MAILEROO_FROM"].filter((name) => !process.env[name]?.trim())
  if (missing.length) {
    throw new Error(`${missing.join(" and ")} must be set: Controller sends verification and password-reset email through Maileroo and will not start without it.`)
  }
}

// Accepts "Name <addr@host>" or a bare "addr@host".
function parseFrom(value: string): { address: string; display_name?: string } {
  const m = value.match(/^\s*(.*?)\s*<([^>]+)>\s*$/)
  if (m) {
    const name = m[1].replace(/^"|"$/g, "").trim()
    return { address: m[2].trim(), ...(name ? { display_name: name } : {}) }
  }
  return { address: value.trim() }
}

export async function sendMail(opts: { to: string; subject: string; html: string; text?: string }) {
  const key = process.env.MAILEROO_API_KEY?.trim()
  const from = process.env.MAILEROO_FROM?.trim()
  if (!key || !from) {
    console.warn(`[mail] MAILEROO_API_KEY/MAILEROO_FROM not set — skipping "${opts.subject}" to ${opts.to}`)
    return false
  }
  try {
    const res = await fetch(API, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "X-Api-Key": key,
      },
      body: JSON.stringify({
        from: parseFrom(from),
        to: { address: opts.to },
        subject: opts.subject,
        html: opts.html,
        plain: opts.text ?? opts.html.replace(/<[^>]+>/g, ""),
      }),
    })
    if (!res.ok) {
      console.error(`[mail] maileroo ${res.status}: ${await res.text()}`)
      return false
    }
    return true
  } catch (error) {
    console.error("[mail] send failed:", error)
    return false
  }
}
