import { useDesign } from '@circi/ui'
import { useRouterState } from '@tanstack/react-router'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { focusRow } from './list-keys.ts'
import { type SelectionStore, useSelectionStore } from './stores/selection-store.ts'
import { usePhone } from './use-phone.ts'
import { searchText, useRestingWrite } from './use-resting-write.ts'

/**
 * The next design's counterpart of `useSelectFromParam`: the row a list page shows as selected is
 * in its address (`?item=`) once it rests there, so Copy link copies it, and the drawer marks it at
 * once (`useShownSelection`). With the switch off nothing is written.
 *
 * An address that names another row (a link, a click in the drawer, Back) is newer than the
 * selection: it is left alone, and `useSelectFromParam` selects that row.
 */
export function useSelectionInAddress(selected: string | undefined): void {
  const next = useDesign() === 'next'
  const { write, cancel } = useRestingWrite('item')
  const param = useRouterState({ select: (s) => searchText(s.location.search, 'item') })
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

/** For a drawer: the item its page shows as selected, or the one the address names until it does. */
export function useShownSelection(param: string | undefined): string | undefined {
  return useSelectionStore((s) => s.shown) ?? param
}

/**
 * For a list page: `open` runs when the item that was pressed in the drawer is the selected one
 * here, which is after the page and its list have loaded.
 */
export function useOpening<T>(
  list: NonNullable<SelectionStore.State['opening']>['list'],
  selected: T | undefined,
  getId: (item: T) => string,
  open: (item: T) => void,
): void {
  const opening = useSelectionStore((s) => s.opening)
  const phone = usePhone()
  useEffect(() => {
    if (opening?.list !== list || selected === undefined || getId(selected) !== opening.id) return
    useSelectionStore.getState().setOpening(undefined)
    // The sheet it was pressed in is gone: the details give the focus back to its row here.
    if (phone) focusRow(document, opening.id)
    open(selected)
  })
}
