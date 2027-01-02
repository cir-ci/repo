import { useEffect, useLayoutEffect, useRef } from 'react'

import { useSelectionStore } from './stores/selection-store.ts'
import { usePaneFocus } from './use-pane-focus.ts'
import { useSelectFromParam } from './use-select-from-param.ts'
import { useSelectableList } from './use-selectable-list.ts'
import { useSelectionInAddress } from './use-selection-in-address.ts'

/**
 * The next design's work queues (Inbox, Reviews, Triage): the drawer is the list, the page shows the item
 * that is selected. This is the page's half: the selection with J / K and Enter, its place in the
 * address (`param`) and in the drawer, and the focus as the item changes. The rules about whose
 * item an action belongs to are `useSelectableList`'s.
 */
export function useQueuePane<T>({
  items,
  getId,
  scope,
  param = 'item',
  onOpen,
  waitsForChoice = false,
}: useQueuePane.Options<T>): useQueuePane.Result<T> {
  const list = useSelectableList({
    items,
    getId,
    scope,
    peekable: false,
    startsEmpty: true,
    waitsForChoice,
    ...(onOpen ? { onOpen } : {}),
  })
  const { selected, choose, leave: handOver } = list
  const id = selected === undefined ? undefined : getId(selected)
  const named = useSelectFromParam(choose, param)
  useSelectionInAddress(id, param)
  // Back from an item to the list it was chosen in: on a phone nothing is chosen there.
  const was = useRef(named)
  useEffect(() => {
    if (waitsForChoice && named === undefined && was.current !== undefined) choose(undefined)
    was.current = named
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as the address changes
  }, [named])
  usePaneFocus(id)

  const leave = useLeaveFromDrawer(selected, getId, handOver)

  const at = items.findIndex((item) => getId(item) === id)
  return {
    selected,
    awaiting: list.awaiting,
    missing: list.missing,
    choose,
    act: list.act,
    leave,
    place: at < 0 ? undefined : { at: at + 1, of: items.length },
  }
}

/**
 * For an item about to leave the list: only the one on screen hands over to another. The drawer's
 * menus call the same (`leave` in the selection store), since they act on the page's list too.
 */
export function useLeaveFromDrawer<T>(
  selected: T | undefined,
  getId: (item: T) => string,
  handOver: (item: T) => void,
): (item: T) => void {
  const id = selected === undefined ? undefined : getId(selected)
  useLayoutEffect(() => {
    const { setLeave } = useSelectionStore.getState()
    setLeave((leaving) => {
      if (selected !== undefined && leaving === id) handOver(selected)
    })
    return () => setLeave(undefined)
  })
  return (item) => {
    if (getId(item) === id) handOver(item)
  }
}

export namespace useQueuePane {
  export interface Options<T> {
    /** In the order the drawer shows them. */
    items: readonly T[]
    getId: (item: T) => string
    /** What the person asked to see (a tab, a find text); see `useSelectableList`. */
    scope: string | undefined
    /** The address's parameter that names the item; `item` by default. */
    param?: string
    /** Enter on the selected item. */
    onOpen?: (item: T) => void
    /** See `useSelectableList`: a phone shows no item until one is chosen in the list. */
    waitsForChoice?: boolean
  }
  export interface Result<T> extends Pick<
    useSelectableList.Result<T>,
    'selected' | 'awaiting' | 'missing' | 'choose' | 'act' | 'leave'
  > {
    /** Where the selected item is in the queue: "3 of 14". */
    place: { at: number; of: number } | undefined
  }
}
