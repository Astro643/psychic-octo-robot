import { clientEntry } from "remix/component"
import type { Handle } from "remix/component"

type RefreshFrameProps = { frame: string }

/**
 * "Updating…" indicator for a named frame. It listens for the frame's `reloadStart` event, so it reacts to every
 * reload of that frame: the Refresh form next to it, and the Console reloading it when a run changes. `finished`
 * settles when the new HTML has rendered, rejects on failure and resolves with an aborted signal when a newer
 * reload replaces this one.
 */
export const RefreshFrame = clientEntry(import.meta.url, function RefreshFrame(handle: Handle<RefreshFrameProps>) {
  let pending = false
  let failed = false

  const follow = async (finished: Promise<AbortSignal>) => {
    pending = true
    failed = false
    handle.update()
    let ok = true
    try {
      await finished
    } catch {
      ok = false
    }
    if (handle.signal.aborted) return
    pending = false
    failed = !ok
    handle.update()
  }

  handle.queueTask(() => {
    handle.frames.get(handle.props.frame)?.addEventListener(
      "reloadStart",
      (event) => {
        void follow(event.finished)
      },
      { signal: handle.signal },
    )
  })

  return () => (
    <span class="runs-state" role="status">
      {pending ? "Updating…" : failed ? "Couldn’t update. Try again." : ""}
    </span>
  )
})
