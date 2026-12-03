import { clientEntry, updateUrl } from "remix/component"
import type { Handle } from "remix/component"

/**
 * Keeps the address bar's #section in step with the heading being read. updateUrl() reflects state the page already
 * shows: it replaces the history entry, and touches neither scroll, focus nor the frame runtime, so Back still leaves
 * the page rather than stepping through every section.
 */
export const DocSpy = clientEntry(import.meta.url, function DocSpy(handle: Handle) {
  handle.queueTask(() => {
    const headings = Array.from(document.querySelectorAll<HTMLElement>(".prose h2[id]"))
    if (headings.length === 0 || typeof IntersectionObserver === "undefined") return

    let current = ""
    const observer = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (!top || top.target.id === current) return
        current = top.target.id
        updateUrl(location.pathname + "#" + current, { signal: handle.signal }).catch(() => {})
      },
      { rootMargin: "0px 0px -70% 0px" },
    )
    for (const heading of headings) observer.observe(heading)
    handle.signal.addEventListener("abort", () => observer.disconnect(), { once: true })
  })

  return () => null
})
