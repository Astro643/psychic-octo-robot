import { clientEntry, on } from "remix/component"
import type { Handle } from "remix/component"

// A type alias, not an interface: client entry props must be plain serializable objects.
type SubmitButtonProps = {
  label: string
  pendingLabel: string
  buttonClass: string
}

/**
 * Submit button with pending UI. Remix's `rmx:navigation` event fires on the submitting button once the form
 * submission is accepted, and its `finished` promise settles after the response has rendered (through redirects),
 * was replaced or cancelled, or failed. The handler's signal aborts on this button's next navigation or when it is
 * removed, so a stale handler never overwrites newer state. The button stays enabled, as the Remix guide does, so a
 * visitor can submit again. Before the script hydrates, or with scripts off, this is an ordinary submit button.
 */
export const SubmitButton = clientEntry(import.meta.url, function SubmitButton(handle: Handle<SubmitButtonProps>) {
  let pending = false

  return () => {
    const { label, pendingLabel, buttonClass } = handle.props
    return (
      <button
        class={buttonClass}
        type="submit"
        aria-busy={pending ? "true" : undefined}
        mix={on("rmx:navigation", async (event, signal) => {
          pending = true
          handle.update()
          try {
            await event.finished
          } catch (error) {
            console.error("[navigation] submission failed:", error)
          }
          if (signal.aborted) return
          pending = false
          handle.update()
        })}
      >
        {pending ? pendingLabel : label}
      </button>
    )
  }
})
