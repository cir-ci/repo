/**
 * What a settings form holds while someone edits it: only their own edits count, field by field,
 * over what is saved. A field they haven't touched follows what is saved, so a colleague's change
 * shows up in it and is never sent back as if it were theirs. Pure logic, tested in Node;
 * `useDraft` is the hook.
 */

const same = (a: unknown, b: unknown) => Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b)

/** A group of fields (not a list, which is one value). */
const isGroup = <V>(value: V): value is V & object =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const sameFields = (a: object, b: object) =>
  same(Object.keys(a).toSorted(), Object.keys(b).toSorted())

function followField<V>(base: V, draft: V, saved: V): V {
  if (same(base, draft)) return saved
  if (isGroup(base) && isGroup(draft) && isGroup(saved)) {
    if (sameFields(base, draft) && sameFields(draft, saved)) return follow(base, draft, saved)
  }
  return draft
}

/** `draft`, made from `base`, over the newer `saved`: the edited fields stay, the others follow. */
export function follow<T extends object>(base: T, draft: T, saved: T): T {
  const next = { ...draft }
  for (const key in next) next[key] = followField(base[key], draft[key], saved[key])
  return next
}

export interface Draft<T extends object> {
  /** What the edits were made on: a field that differs from it is an edit. */
  base: T
  values: T
}

/** The draft over what is saved now; the same object when nothing saved has changed. */
export function rebased<T extends object>(draft: Draft<T>, saved: T): Draft<T> {
  if (same(draft.base, saved)) return draft
  return { base: saved, values: follow(draft.base, draft.values, saved) }
}
