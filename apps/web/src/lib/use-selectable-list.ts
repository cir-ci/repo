import { useEffect } from 'react'

import { handFocusTo, leavesKeyToFocus, nextAfterRemoval } from './list-keys.ts'
import { useShortcutHandlers } from './shortcuts.ts'
import { useListStore } from './stores/list-store.ts'
import { useListNavigation, type NavGroup } from './use-list-navigation.ts'
import { useTrackedSelection } from './use-tracked-selection.ts'
import { useUnlistedLink } from './use-unlisted-link.ts'

/**
 * What a list screen (Inbox, Triage, the builds list) shares: the selected row (the store's cursor,
 * else the first row, kept through live updates by `useTrackedSelection`, whose rule applies), J / K
 * that move it and the focus together, the preview pane's flag, the Enter / Space shortcuts, and
 * `leave` for an item that leaves the list. The store is reset when the screen unmounts, so the
 * next list starts clean.
 *
 * Space (`peek`) toggles the preview unless `peekable` is false; Enter (`open`) calls `onOpen`
 * with the selected row, through `act` like every other key. Both leave the key to a focused control (`leavesKeyToFocus`).
 */
export function useSelectableList<T>({
  items,
  getId,
  groups,
  scope,
  onOpen,
  peekable = true,
  startsEmpty = false,
  waitsForChoice = false,
}: useSelectableList.Options<T>): useSelectableList.Result<T> {
  const chosen = useListStore((s) => s.cursorId)
  const onChoose = useListStore((s) => s.setCursorId)
  const peek = useListStore((s) => s.peek)
  const togglePeek = useListStore((s) => s.togglePeek)
  useEffect(() => () => useListStore.getState().reset(), [])

  const unlisted = useUnlistedLink(chosen, items.map(getId))
  const { selected, missing, awaiting, choose, act } = useTrackedSelection({
    items,
    getId,
    chosen,
    onChoose,
    scope,
    first:
      (waitsForChoice && chosen === undefined) || (startsEmpty && unlisted) ? undefined : items[0],
  })

  const {
    ref: listElement,
    listRef,
    rowProps,
  } = useListNavigation({
    items,
    getId,
    selectedId: selected === undefined ? undefined : getId(selected),
    onSelect: (item) => choose(getId(item)),
    ...(groups ? { groups } : {}),
  })

  /** Selects and focuses the row an item about to leave the list hands over to. */
  const leave = (item: T) => {
    const next = nextAfterRemoval(items, getId, getId(item))
    choose(next)
    if (next) handFocusTo(listElement.current, next)
  }

  const empty = selected === undefined
  useShortcutHandlers({
    ...(onOpen
      ? {
          open: (_action, event) => {
            if (leavesKeyToFocus(event) || empty) return false
            act(onOpen)
            return undefined
          },
        }
      : {}),
    ...(peekable
      ? {
          peek: (_action, event) => {
            if (leavesKeyToFocus(event) || empty) return false
            togglePeek()
            return undefined
          },
        }
      : {}),
  })

  return {
    selected,
    missing,
    awaiting,
    choose,
    act,
    peek,
    togglePeek,
    listElement,
    listRef,
    rowProps,
    leave,
  }
}

export namespace useSelectableList {
  export interface Options<T> {
    items: readonly T[]
    getId: (item: T) => string
    /** The items by group, when some can be collapsed (see `useListNavigation`). */
    groups?: readonly NavGroup<T>[] | undefined
    /**
     * What the person asked to see (a tab, a filter): when it changes, a selection that isn't in
     * the new rows starts over. Undefined while the previous rows are still shown.
     */
    scope: string | undefined
    /** Enter on the selected row. */
    onOpen?: (item: T) => void
    /** Whether Space toggles the preview pane. Default true. */
    peekable?: boolean
    /**
     * With a link to an item that isn't here nothing is selected, so J goes to the first row.
     * Default false: the first row is selected. The next design's.
     */
    startsEmpty?: boolean
    /** Nothing is selected until something is chosen: the next design's phone, which starts on the list. */
    waitsForChoice?: boolean
  }
  export interface Result<T> {
    /** The row to show as selected. A key that changes something goes through `act` instead. */
    selected: T | undefined
    /** The person's choice (a link) isn't in the list, or not yet. */
    missing: boolean
    /** The same, also while the list has no rows at all. */
    awaiting: boolean
    /** The person moved the selection (undefined: back to the first row). */
    choose: (id: string | undefined) => void
    /** Runs a key's action on the selected item, or says why it can't. */
    act: (run: (item: T) => void) => void
    peek: boolean
    togglePeek: () => void
    listElement: ReturnType<typeof useListNavigation>['ref']
    listRef: ReturnType<typeof useListNavigation>['listRef']
    rowProps: (id: string) => { 'data-row-id': string }
    /**
     * Call it for an item about to leave the list, before the change that takes it out (`useChange`),
     * in the same step: the next key press then acts on the row that is selected now.
     */
    leave: (item: T) => void
  }
}
