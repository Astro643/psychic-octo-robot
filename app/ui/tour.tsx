import { clientEntry } from "remix/component"
import type { Handle } from "remix/component"

import { startTour } from "./tour-engine.ts"

/** Runs the guided walkthrough on the page it is rendered in, and cleans up when that page goes away. */
export const Tour = clientEntry(import.meta.url, function Tour(handle: Handle) {
  handle.queueTask(() => {
    if (handle.signal.aborted) return
    const stop = startTour()
    handle.signal.addEventListener("abort", stop, { once: true })
  })

  return () => null
})
