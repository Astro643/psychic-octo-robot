import {
  detectMultipleImportMapSupport,
  importModule,
  preloadShim,
} from "remix/multiple-import-maps-polyfill"
import { defaultResolveFrame, run } from "remix/component"

// Pages whose HTML is the same for every visitor. Only these may be replayed from the HTTP cache on Back/Forward;
// the Console address, plan, verify and the auth pages depend on who is signed in, so they always go to the network.
const PUBLIC_PAGES = new Set(["/", "/docs", "/about", "/announcements", "/privacy", "/terms"])

const publicPath = (url: string) => {
  const { pathname } = new URL(url)
  return pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname
}

run({
  async loadModule(moduleUrl, exportName) {
    const mod = await importModule(moduleUrl)
    const Component = mod[exportName]
    if (typeof Component !== "function") {
      throw new Error(`Unknown component: ${moduleUrl}#${exportName}`)
    }
    return Component
  },
  async processClientEntryPreloads(preloads) {
    if (await detectMultipleImportMapSupport()) return preloads

    preloadShim(preloads)
    return []
  },
  resolveFrame(src, options) {
    const navigationType = options?.navigationType
    // Page-level navigations only (no named target); frame reloads and the Console's polling commit immediately.
    const animate = !options?.target && navigationType !== undefined && navigationType !== "reload"

    return defaultResolveFrame(src, options, {
      // Back/Forward to a public page renders from the HTTP cache. Safari restores the saved scroll position only
      // when the destination renders immediately, and a network round trip is what it was missing.
      fetch(url, init) {
        // "?console" asks for a signed-in area, so it always goes to the network.
        const replay = navigationType === "traverse" && PUBLIC_PAGES.has(publicPath(url)) && !new URL(url).searchParams.has("console")
        return fetch(url, replay ? { ...init, cache: "force-cache" } : init)
      },
      // Cross-fade page navigations with a same-document view transition, unless the visitor prefers less motion.
      async commit(commitFrame, { signal }) {
        if (
          !animate ||
          !document.startViewTransition ||
          matchMedia("(prefers-reduced-motion: reduce)").matches ||
          signal.aborted
        ) {
          return commitFrame()
        }

        const transition = document.startViewTransition(commitFrame)
        const skip = () => transition.skipTransition()
        signal.addEventListener("abort", skip, { once: true })
        void transition.ready.catch(() => {})
        try {
          await transition.finished
        } finally {
          signal.removeEventListener("abort", skip)
        }
      },
    })
  },
})
