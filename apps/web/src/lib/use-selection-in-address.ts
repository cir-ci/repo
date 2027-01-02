import { useDesign } from '@circi/ui'
import { useRouterState } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { useSelectionStore } from './stores/selection-store.ts'
import { searchText, useRestingWrite } from './use-resting-write.ts'

/**
 * The next design's counterpart of `useSelectFromParam`: the row a list page shows as selected is
 * in its address (`?item=`, or `param`) once it rests there, so Copy link copies it, and the drawer marks it at
 * once (`useShownSelection`). With the switch off nothing is written.
 *
 * An address that names another row (a link, a click in the drawer, Back) is newer than the
 * selection: it is left alone, and `useSelectFromParam` selects that row.
 */
export function useSelectionInAddress(selected: string | undefined, name = 'item'): void {
  const next = useDesign() === 'next'
  const { write, cancel } = useRestingWrite(name)
  const param = useRouterState({ select: (s) => searchText(s.location.search, name) })
  // While another page loads, the address is already its own.
  const here = useRouterState({
    select: (s) => s.status === 'idle' || s.resolvedLocation?.pathname === s.location.pathname,
  })
  useShowSelection(selected)
  const seen = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!next || !here) return
    const linked = param !== seen.current && param !== useSelectionStore.getState().written
    seen.current = param
    if (selected === undefined || (linked && param !== undefined && param !== selected)) cancel()
    else write(selected)
  }, [next, here, selected, param, write, cancel])
}

/**
 * For a page whose selection is a parameter of its address: the choice as it is now, and how to
 * change it. The choice changes at once, the address once it rests.
 */
export function useChoiceInAddress(
  param: string,
  /** What else the choice belongs to (a workspace, a tab): another one starts from the address. */
  scope: string,
): readonly [string | undefined, (id: string | undefined) => void] {
  const { write } = useRestingWrite(param)
  const value = useRouterState({ select: (s) => searchText(s.location.search, param) })
  const written = useSelectionStore((s) => s.written)
  const [at, setAt] = useState({ value, scope })
  const [choice, setChoice] = useState<{ id: string | undefined }>()
  if (at.value !== value || at.scope !== scope) {
    setAt({ value, scope })
    // The address catching up is no news: the person may be further already.
    if (at.scope !== scope || value !== written) setChoice(undefined)
  }
  return [
    choice ? choice.id : value,
    (id) => {
      setChoice({ id })
      write(id)
    },
  ]
}

/** Tells the drawer which item the page shows as selected. */
export function useShowSelection(selected: string | undefined): void {
  useLayoutEffect(() => {
    const { setShown } = useSelectionStore.getState()
    setShown(selected)
    return () => setShown(undefined)
  }, [selected])
}

/**
 * The item a list keeps, also where its group is folded: the one the address names, and once the
 * page has written to the address (or it names none), the one the page shows as selected.
 */
export function useKeptItem(name = 'item'): string | undefined {
  const param = useRouterState({ select: (s) => searchText(s.location.search, name) })
  const written = useSelectionStore((s) => s.written)
  const shown = useSelectionStore((s) => s.shown)
  return param === undefined || param === written ? (shown ?? param) : param
}

/** For a drawer: the item its page shows as selected, or the one the address names until it does. */
export function useShownSelection(param: string | undefined): string | undefined {
  return useSelectionStore((s) => s.shown) ?? param
}
