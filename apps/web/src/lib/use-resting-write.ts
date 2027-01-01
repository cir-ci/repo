import { useNavigate, useRouter, useRouterState } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef } from 'react'

import { useSelectionStore } from './stores/selection-store.ts'

/** How long the selection rests before the address follows it. */
export const REST_MS = 150

/** The keys that move a selection: while they go on, it isn't at rest. Any other input ends it. */
const MOVES = new Set(['j', 'k', 'J', 'K', 'ArrowDown', 'ArrowUp'])

/**
 * Writes the selected item to the address (`?item=`, `?review=`), replacing the entry, once the
 * selection has rested. Not at every step: WebKit refuses more than 100 changes in 10 seconds and
 * throws, and a held J would get there. Another key or a press writes at once, so what it does (open
 * the build, copy the link) finds the address up to date.
 *
 * The page and the drawer never wait for it: they go by the page's own state and the selection
 * store. Another address (a link, Back, another page) drops a write that is still waiting.
 */
export function useRestingWrite(param: string): useRestingWrite.Result {
  const router = useRouter()
  const navigate = useNavigate()
  const waiting = useRef<{ id: string | undefined; path: string; timer: number }>(undefined)
  const value = useRouterState({ select: (s) => searchText(s.location.search, param) })

  const cancel = useCallback(() => {
    clearTimeout(waiting.current?.timer)
    waiting.current = undefined
  }, [])

  const flush = useCallback(() => {
    const next = waiting.current
    cancel()
    if (!next || router.latestLocation.pathname !== next.path) return
    const store = useSelectionStore.getState()
    store.setWritten(next.id)
    store.setOpening(undefined)
    void navigate({
      to: '.',
      search: ({ [param]: _was, ...rest }: Record<string, unknown>) =>
        next.id === undefined ? rest : { ...rest, [param]: next.id },
      replace: true,
      resetScroll: false,
    })
  }, [cancel, navigate, param, router])

  const write = useCallback(
    (id: string | undefined) => {
      cancel()
      const { pathname: path, search } = router.latestLocation
      if (searchText(search, param) === id) return
      waiting.current = { id, path, timer: window.setTimeout(flush, REST_MS) }
    },
    [cancel, flush, param, router],
  )

  useEffect(() => {
    const store = useSelectionStore.getState()
    if (value === store.written) return
    store.setWritten(undefined)
    cancel()
  }, [value, cancel])
  useEffect(() => cancel, [cancel])
  useEffect(() => () => useSelectionStore.getState().setWritten(undefined), [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!MOVES.has(event.key)) flush()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    window.addEventListener('pointerdown', flush, { capture: true })
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true })
      window.removeEventListener('pointerdown', flush, { capture: true })
    }
  }, [flush])

  return useMemo(() => ({ write, cancel }), [write, cancel])
}

/** A parameter of the address, when it has one. */
export function searchText(search: Record<string, unknown>, param: string): string | undefined {
  const value = search[param]
  return typeof value === 'string' && value !== '' ? value : undefined
}

export namespace useRestingWrite {
  export interface Result {
    /** The selection moved to `id` (undefined: none): the address says so once it rests. */
    write: (id: string | undefined) => void
    /** Forgets a write that is still waiting. */
    cancel: () => void
  }
}
