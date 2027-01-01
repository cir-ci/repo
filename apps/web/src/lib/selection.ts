/**
 * Which row of a list is selected, through changes nobody on this page made. Pure logic, tested in
 * Node; `useTrackedSelection` is the hook.
 */
export interface Selection {
  /** What the page gave last (a store's cursor, the address), to notice when it changes. */
  chosen: string | undefined
  /** The person's last choice, from the page or from `choose`: whichever came last. */
  choice: string | undefined
  /** A choice that hasn't been in the list yet (a link to something new): selected once it is. */
  awaited: string | undefined
  shown: string | undefined
  /** The rows as last shown: where a row that has gone used to be. */
  order: readonly string[]
  scope: string | undefined
  /** The rows of this scope haven't been seen yet: the first of them may be picked. */
  fresh: boolean
  /** The selected row was here and went away by itself, so `shown` is not one the person picked. */
  lost: boolean
  /** How many times `shown` moved to another row without the person asking. */
  handovers: number
}

export interface SelectionInput {
  ids: readonly string[]
  chosen: string | undefined
  /** What the person asked to see (a tab, a filter). Undefined: still showing the previous. */
  scope: string | undefined
  /** The row to pick when there is nothing to go by; undefined picks none. */
  first: string | undefined
}

export const startSelection = ({ chosen, scope }: SelectionInput): Selection => ({
  chosen,
  choice: chosen,
  awaited: chosen,
  shown: chosen,
  order: [],
  scope,
  fresh: chosen === undefined,
  lost: false,
  handovers: 0,
})

/** The selection after the person chose `id` (undefined: none, so the first row again). */
export const choosing = (
  was: Selection,
  id: string | undefined,
  ids: readonly string[],
): Selection => ({
  ...was,
  choice: id,
  awaited: id !== undefined && !ids.includes(id) ? id : undefined,
  shown: id,
  fresh: id === undefined,
  lost: false,
})

/** The selection over the rows of now; the same object when nothing about it changed. */
export function trackSelection(was: Selection, input: SelectionInput): Selection {
  const { ids, chosen, first } = input
  const has = (id: string | undefined) => id !== undefined && ids.includes(id)
  const scope = input.scope ?? was.scope
  let { choice, awaited, shown, fresh, lost } = was
  let asked = false
  if (scope !== was.scope) {
    asked = true
    fresh = true
    // Other rows were asked for, and the person's choice may be among them (a group opened).
    if (has(choice)) shown = choice
  }
  // The page catching up with `choosing` (an address changes a moment later) is no new choice.
  if (chosen !== was.chosen && chosen !== choice) {
    asked = true
    choice = chosen
    awaited = chosen
    shown = chosen
    fresh = chosen === undefined
    lost = false
  }
  if (ids.length > 0) {
    if (has(awaited)) {
      shown = awaited
      awaited = undefined
      lost = false
    } else if (lost && has(choice)) {
      shown = choice
      lost = false
    } else if (!has(shown)) {
      // Something took the row away, unless the person asked for other rows or had none yet.
      if (!fresh && awaited === undefined && shown !== undefined) lost = true
      shown = (fresh || shown === undefined ? undefined : neighbour(was.order, shown, ids)) ?? first
    }
    if (fresh) lost = false
    fresh = false
  }
  const moved = !asked && shown !== was.shown && was.shown !== undefined
  const next: Selection = {
    chosen,
    choice,
    awaited,
    shown,
    order: ids.length === 0 || sameIds(was.order, ids) ? was.order : ids,
    scope,
    fresh,
    lost,
    handovers: moved && was.order.includes(was.shown ?? '') ? was.handovers + 1 : was.handovers,
  }
  return sameSelection(was, next) ? was : next
}

const sameSelection = (a: Selection, b: Selection) =>
  a.chosen === b.chosen &&
  a.choice === b.choice &&
  a.awaited === b.awaited &&
  a.shown === b.shown &&
  a.order === b.order &&
  a.scope === b.scope &&
  a.fresh === b.fresh &&
  a.lost === b.lost

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i])

/** The nearest row still there: the one after the row that went, else the one before. */
function neighbour(
  order: readonly string[],
  gone: string,
  ids: readonly string[],
): string | undefined {
  const at = order.indexOf(gone)
  if (at < 0) return undefined
  const here = new Set(ids)
  return (
    order.slice(at + 1).find((id) => here.has(id)) ??
    order.slice(0, at).findLast((id) => here.has(id))
  )
}
