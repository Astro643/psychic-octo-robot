import { clientEntry, css } from "remix/component"
import type { Handle } from "remix/component"

const barStyle = css({
  "@keyframes np-run": {
    "0%": { transform: "translateX(-100%)" },
    "100%": { transform: "translateX(350%)" },
  },
  position: "fixed",
  top: 0,
  left: 0,
  right: 0,
  height: "2px",
  zIndex: 100,
  overflow: "hidden",
  pointerEvents: "none",
  opacity: 0,
  transition: "opacity .15s ease",
  "&.on": { opacity: 1 },
  "& i": {
    display: "block",
    width: "30%",
    height: "100%",
    background: "var(--ink)",
    animation: "np-run 1.1s ease-in-out infinite",
  },
  "@media (prefers-reduced-motion: reduce)": {
    "& i": { animation: "none", width: "100%", opacity: 0.5 },
  },
})

/**
 * Thin progress bar under the top edge while a navigation is in flight. Remix 3.3's `rmx:navigation` event,
 * heard on `window` in capture mode, covers links, forms, programmatic navigation and Back/Forward, and
 * `event.finished` settles when the destination has rendered or the navigation failed or was replaced.
 */
export const NavProgress = clientEntry(import.meta.url, function NavProgress(handle: Handle) {
  let active = 0

  handle.queueTask(() => {
    window.addEventListener(
      "rmx:navigation",
      (event) => {
        active++
        handle.update()
        const done = () => {
          active = Math.max(0, active - 1)
          if (!handle.signal.aborted) handle.update()
        }
        event.finished.then(done, done)
      },
      { capture: true, signal: handle.signal },
    )
  })

  return () => (
    <div class={active > 0 ? "on" : undefined} aria-hidden="true" mix={barStyle}>
      <i />
    </div>
  )
})
