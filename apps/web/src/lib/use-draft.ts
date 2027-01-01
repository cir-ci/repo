import { useState } from 'react'

import { type Draft, rebased } from './draft.ts'

/**
 * The state of a form with Save and Discard over fetched settings. `saved` is the form's values as
 * they are saved now, read from the query on every render: fields the person hasn't edited follow
 * it, and their edits stay through any refetch. Work out what to send by comparing `values` with
 * `saved`, so only edits are sent.
 */
export function useDraft<T extends object>(saved: T): useDraft.Return<T> {
  const [state, setState] = useState<Draft<T>>({ base: saved, values: saved })
  const draft = rebased(state, saved)
  // Remembered at once: a field that has become the same as the saved one is no longer an edit,
  // and follows the next change.
  if (draft !== state) setState(draft)
  return {
    values: draft.values,
    edit: (change) => setState((d) => ({ ...d, values: { ...d.values, ...change } })),
    discard: () => setState({ base: saved, values: saved }),
    settle: (sent) => setState((d) => ({ base: sent, values: d.values })),
  }
}

export namespace useDraft {
  export interface Return<T extends object> {
    values: T
    edit: (change: Partial<T>) => void
    discard: () => void
    /**
     * After a save: the `values` it was made from are saved, so they're no longer edits (the
     * server may keep them trimmed, or never send them back, like a password). What was typed
     * while it was saving still is.
     */
    settle: (sent: T) => void
  }
}
