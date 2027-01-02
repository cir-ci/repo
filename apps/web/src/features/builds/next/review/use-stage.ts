import { type RefObject, useEffect, useLayoutEffect, useState } from 'react'

import { leavesKeyToFocus } from '#lib/list-keys.ts'
import { useShortcutHandlers } from '#lib/shortcuts.ts'

import type { Size } from './stage-model.ts'

/** The size of an element's inside, kept up to date; undefined until it is measured. */
export function useRoom(ref: RefObject<HTMLElement | null>, enabled: boolean): Size | undefined {
  const [room, setRoom] = useState<Size>()
  useLayoutEffect(() => {
    const el = ref.current
    if (!enabled || !el) return undefined
    const measure = () =>
      setRoom((was) =>
        was?.width === el.clientWidth && was.height === el.clientHeight
          ? was
          : { width: el.clientWidth, height: el.clientHeight },
      )
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref, enabled])
  return room
}

/**
 * Space held down shows the baseline where this build's image is, and letting go (or leaving the
 * window) shows this build again. A focused button keeps its Space.
 */
export function useHoldToFlip(enabled: boolean, onFlip: (on: boolean) => void): void {
  useShortcutHandlers({
    peekBaseline: (_action, event) => {
      if (!enabled || leavesKeyToFocus(event)) return false
      if (!event.repeat) onFlip(true)
      return undefined
    },
  })
  useEffect(() => {
    if (!enabled) return undefined
    const up = (event: KeyboardEvent) => {
      if (event.key === ' ') onFlip(false)
    }
    const leave = () => onFlip(false)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', leave)
    return () => {
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', leave)
    }
  }, [enabled, onFlip])
}
