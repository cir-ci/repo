import { useEffect, useRef } from 'react'

import { focusRow } from './list-keys.ts'

const OVERLAY = '[role="menu"], [role="dialog"], [role="alertdialog"]'

/**
 * For a pane that shows one item at a time under its own `key`: when another item takes its place,
 * it starts at its top, and a focus that went with the old one moves to the new one's heading (the
 * element with its ID as `data-row-id`), which also reads it out. A focus elsewhere (the drawer's
 * row, a field) stays. A menu or dialog that made the change closes first.
 */
export function usePaneFocus(id: string | undefined): void {
  const before = useRef(id)
  useEffect(() => {
    const was = before.current
    before.current = id
    if (id === undefined || was === undefined || was === id) return undefined
    document.getElementById('content')?.scrollTo({ top: 0 })
    let frame = 0
    const hand = () => {
      const active = document.activeElement
      if (active?.closest(OVERLAY)) frame = requestAnimationFrame(hand)
      else if (!active || active === document.body || active.id === 'content')
        focusRow(document.getElementById('content'), id)
    }
    hand()
    return () => cancelAnimationFrame(frame)
  }, [id])
  useFocusAfterToast(id)
}

const TOAST = ':is([role="dialog"], [role="alertdialog"])[data-tone]'

/** A toast takes the focus with it when its Undo or Dismiss was pressed: the item's heading gets it. */
function useFocusAfterToast(id: string | undefined): void {
  const latest = useRef(id)
  useEffect(() => {
    latest.current = id
  })
  useEffect(() => {
    let frame = 0
    const onClick = (event: MouseEvent) => {
      const pressed = event.target instanceof Element ? event.target.closest('button') : null
      if (!pressed?.closest(TOAST)) return
      const hand = () => {
        if (pressed.isConnected) frame = requestAnimationFrame(hand)
        else if (document.activeElement === document.body && latest.current !== undefined)
          focusRow(document.getElementById('content'), latest.current)
      }
      cancelAnimationFrame(frame)
      hand()
    }
    document.addEventListener('click', onClick, true)
    return () => {
      document.removeEventListener('click', onClick, true)
      cancelAnimationFrame(frame)
    }
  }, [])
}
