import { useEffect, useRef } from 'react'

import { isHandledElsewhere, keysHeld } from './shortcuts.ts'
import { useShortcutStore } from './stores/shortcut-store.ts'

/**
 * `/` goes to a list's find field from anywhere on the page that is not typing or in a dialog.
 * `go` says whether it did; if not, the key is left alone.
 */
export function useSlashKey(go: () => boolean): void {
  const latest = useRef(go)
  useEffect(() => {
    latest.current = go
  })
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== '/' || event.defaultPrevented || event.isComposing) return
      if (isHandledElsewhere(event.target, event)) return
      if (useShortcutStore.getState().drafting.size > 0 || keysHeld(event)) return
      if (latest.current()) event.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
