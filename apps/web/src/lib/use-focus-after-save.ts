import { type FocusEvent, type RefCallback, useEffect, useRef } from 'react'

/**
 * Save and Discard leave (or are disabled) once a form has no changes, and the keyboard focus with
 * them: the next Tab would begin at the top of the page. Spread the result on the form's outermost
 * element, which takes the focus then, so Tab goes on inside it. A focus that went elsewhere stays
 * there.
 */
export function useFocusAfterSave(dirty: boolean): useFocusAfterSave.Result {
  const root = useRef<HTMLElement>(null)
  const last = useRef<Element>(null)
  useEffect(() => {
    if (dirty) return
    const button = last.current
    last.current = null
    // While it is still saving, the button is only marked as disabled; it is a moment later.
    const stays = button?.isConnected && !button.matches(':disabled,[aria-disabled="true"]')
    if (!button?.matches('button') || stays) return
    const at = document.activeElement
    if (at === null || at === document.body || at === button)
      root.current?.focus({ preventScroll: true })
  }, [dirty])
  return {
    ref: (element) => {
      root.current = element
    },
    tabIndex: -1,
    onFocus: (event) => {
      last.current = event.target
    },
  }
}

export namespace useFocusAfterSave {
  export interface Result {
    ref: RefCallback<HTMLElement>
    tabIndex: -1
    onFocus: (event: FocusEvent) => void
  }
}
