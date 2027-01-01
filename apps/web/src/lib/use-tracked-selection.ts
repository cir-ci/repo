import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { focusRow } from './list-keys.ts'
import { choosing, startSelection, trackSelection } from './selection.ts'
import { useToastStore } from './stores/toast-store.ts'
import { toast } from './toast.ts'

const LOST = 'That item was handled by someone else. Choose an item to go on.'
const MISSING = "The item you opened isn't in this list. Choose an item to go on."

/**
 * The selected row of a list that changes under the person (live updates, colleagues).
 *
 * The rule, here and in `useActionTarget`: an action belongs to the item it was opened or selected
 * for. When the selected row goes away by itself its neighbor is shown, but a key that changes
 * something does nothing, and says why, until the person moves the selection or clicks. So a page
 * runs such a key through `act`, and draws the buttons about the selected item under a `key` (the
 * item's ID, or `handovers`): a focused button then goes with its item, and the focus moves to the
 * neighbor's row.
 */
export function useTrackedSelection<T>({
  items,
  getId,
  rowId = getId,
  chosen,
  onChoose,
  scope,
  first,
  refusal,
}: useTrackedSelection.Options<T>): useTrackedSelection.Result<T> {
  const ids = items.map(getId)
  const input = { ids, chosen, scope, first: first === undefined ? undefined : getId(first) }
  const [state, setState] = useState(() => startSelection(input))
  const [handedOver, setHandedOver] = useState<{ hadFocus: boolean }>()
  const next = trackSelection(state, input)
  if (next !== state) {
    setState(next)
    if (next.handovers !== state.handovers) setHandedOver({ hadFocus: hasFocus() })
  }
  const selected = items.find((item) => getId(item) === next.shown)

  const row = selected === undefined ? undefined : rowId(selected)
  useLayoutEffect(() => {
    // Only a focus that went with the row, or with a button of its pane: never one elsewhere.
    if (handedOver?.hadFocus && !hasFocus() && row !== undefined) focusRow(document, row)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once for each handover
  }, [handedOver])

  const missing = next.awaited !== undefined && ids.length > 0
  const refusing = next.lost
    ? (refusal?.lost ?? LOST)
    : missing
      ? (refusal?.missing ?? MISSING)
      : ''
  const refused = useRef<string>(undefined)
  // The message goes once it no longer holds: the person chose again, or there is another reason.
  useEffect(
    () => () => {
      if (refused.current !== undefined) useToastStore.getState().dismiss(refused.current)
      refused.current = undefined
    },
    [refusing],
  )
  return {
    selected,
    lost: next.lost,
    missing,
    awaiting: next.awaited !== undefined,
    handovers: next.handovers,
    choose: (id) => {
      setState((s) => choosing(s, id, ids))
      onChoose(id)
    },
    act: (run) => {
      if (refusing) {
        // Said once: pressing again while it is on screen adds nothing.
        const open = useToastStore.getState().toasts.some((t) => t.id === refused.current)
        if (!open) refused.current = toast(refusing)
      } else if (selected !== undefined) run(selected)
    },
  }
}

const hasFocus = () => document.activeElement !== null && document.activeElement !== document.body

export namespace useTrackedSelection {
  export interface Options<T> {
    items: readonly T[]
    getId: (item: T) => string
    /** The row's `data-row-id`, when it isn't the ID the selection goes by. */
    rowId?: (item: T) => string
    /** The page's own memory of the choice: a store's cursor, or the address. */
    chosen: string | undefined
    /** Remembers a choice there; `choose` calls it, so a page never does. */
    onChoose: (id: string | undefined) => void
    /**
     * What the person asked to see (a tab, a filter): when it changes, a selection that isn't in
     * the new rows starts over. Without it that would look like a row somebody took away.
     * Undefined while the previous rows are still shown.
     */
    scope: string | undefined
    /** The row to show when nothing was chosen; undefined shows none. */
    first: T | undefined
    /** What a refused key says, where "item" isn't the word. */
    refusal?: { lost: string; missing: string }
  }
  export interface Result<T> {
    /** The row to show as selected. A key that changes something goes through `act` instead. */
    selected: T | undefined
    /** The person's choice went away by itself; `selected` is its neighbor. */
    lost: boolean
    /** The person's choice (a link) hasn't been in the list; it is selected if it comes. */
    missing: boolean
    /** The same, also while the list has no rows at all. */
    awaiting: boolean
    /** Changes each time another row is shown without the person asking. */
    handovers: number
    /** The person moved the selection. */
    choose: (id: string | undefined) => void
    /** Runs a key's action on the selected item, or says why it can't. */
    act: (run: (item: T) => void) => void
  }
}
