import { useEffect, useRef } from 'react'

/**
 * Catches the focus when what had it leaves the page (a button that did its work, a row that went to
 * another group): `fallback` gets it, instead of the body, where the next Tab starts from the top.
 */
export function useFocusKept(fallback: () => HTMLElement | null | undefined): void {
  const last = useRef<Element>(null)
  const find = useRef(fallback)
  useEffect(() => {
    find.current = fallback
    if (!last.current || last.current.isConnected) return undefined
    // A dialog that closes gives the focus back by itself, a moment later.
    const timer = setTimeout(() => {
      if (!last.current || last.current.isConnected) return
      last.current = null
      if (document.activeElement === document.body) find.current()?.focus({ preventScroll: true })
    }, 50)
    return () => clearTimeout(timer)
  })
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      last.current = event.target instanceof Element ? event.target : null
    }
    // Left on purpose (a press on the page), nothing is lost. An element that is being taken away
    // says the same, so look again once it would be gone.
    const onLeave = (event: FocusEvent) => {
      const left = event.target
      if (event.relatedTarget !== null || !(left instanceof Element)) return
      setTimeout(() => {
        if (left.isConnected && last.current === left && document.activeElement !== left)
          last.current = null
      })
    }
    document.addEventListener('focusin', onFocus)
    document.addEventListener('focusout', onLeave)
    return () => {
      document.removeEventListener('focusin', onFocus)
      document.removeEventListener('focusout', onLeave)
    }
  }, [])
}
