import type { Undo } from '@circi/api'
import { type QueryClient, type QueryKey, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { isOffline, OFFLINE } from './http.ts'
import type { CachePatch } from './optimistic.ts'
import { pendingChanges } from './pending-changes.ts'
import type { ToastDecision } from './stores/toast-store.ts'
import { toast } from './toast.ts'
import { refreshAll, type UndoScope, withUndo } from './undo.ts'

/**
 * A change someone makes from a list or a review (approve, dismiss, snooze, delete): what is sent,
 * how the cache looks at once, and what the toast says. One pattern for every screen:
 *
 * - The page moves its selection first (`useSelectableList`'s `leave`, or its own), then calls
 *   `run`: the row goes in the same step, and the next key press acts on the next row.
 * - The toast and its Undo belong to the change, not to the page: they appear when the answer
 *   comes, wherever the person is by then, once for each of several overlapping changes.
 * - Nothing a page does waits for the answer, so a late one never navigates or moves a selection.
 */
export interface Change<V, R> {
  /** The end of "Couldn't …" when it fails ("approve"). */
  what: string
  send: (vars: V) => Promise<R>
  /** The cached data as it looks once the change is made (safe to apply twice). */
  patches?: (vars: V) => readonly CachePatch[]
  /** The queries that show the same facts, refetched once it has an answer. */
  refresh: (vars: V) => readonly QueryKey[]
  /** What the toast says once it is made; null says nothing. */
  said?: (answer: R, vars: V) => Said | null
  /**
   * Changes with the same name are sent one after the other, in the order they were made: two
   * decisions on one build must reach the server in that order. Left out: they may overlap.
   */
  queue?: (vars: V) => string
}

export interface Said {
  message: string
  /** The answer's undo token: with one, the toast carries Undo. */
  undo?: Undo.Token | null
  /** Whose undo it is; needed only for a project's (see `UndoScope`). */
  scope?: UndoScope
  /** What to say when the undo fails for no reason the server gave. */
  undoFailed?: string
  /** For a decision on screenshots in the next design: see `ToastInput.decision`. */
  decision?: ToastDecision
  /** Called once the person took it back. */
  undone?: () => void
}

/**
 * Makes a change: shows it in the cache before returning, sends it, and toasts the outcome.
 * Everything is taken from `change` and `vars` now, so a page that has since moved to another
 * build or project (or is gone) alters nothing. Rejects as `send` does, after the failure's toast.
 */
export function runChange<V, R>(
  queryClient: QueryClient,
  change: Change<V, R>,
  vars: V,
): Promise<R> {
  const pending = pendingChanges(queryClient).begin(
    change.patches?.(vars) ?? [],
    change.refresh(vars),
  )
  const queue = change.queue?.(vars)
  const mutation = queryClient.getMutationCache().build<R, Error, V, void>(queryClient, {
    meta: { what: change.what },
    // Offline it fails at once and says so, instead of looking saved while it waits.
    networkMode: 'always',
    mutationFn: () => change.send(vars),
    ...(queue === undefined ? {} : { scope: { id: queue } }),
    onSuccess: (answer) => {
      if (!pending.live()) return
      const said = change.said?.(answer, vars)
      if (!said) return
      const { message, undo = null, scope = null, undoFailed, undone, decision } = said
      const refresh = async () => {
        await refreshAll(queryClient)()
        undone?.()
      }
      toast.show({
        ...withUndo(message, undo, scope, refresh, undoFailed),
        ...(decision ? { decision } : {}),
      })
    },
    onError: () => pending.fail(),
    onSettled: () => pending.settle(),
  })
  return mutation.execute(vars)
}

/** `runChange` for a component, with how its own calls are going. */
export function useChange<V, R>(change: Change<V, R>): useChange.Result<V> {
  const queryClient = useQueryClient()
  const [state, setState] = useState<{ running: number; error: Error | null }>({
    running: 0,
    error: null,
  })
  const run = async (vars: V): Promise<boolean> => {
    setState((s) => ({ running: s.running + 1, error: null }))
    // Not after an `await`: the cache changes in the same step as the key press.
    const answer = runChange(queryClient, change, vars)
    try {
      await answer
      setState((s) => ({ ...s, running: s.running - 1 }))
      return true
    } catch (error) {
      const known = error instanceof Error ? error : new Error(String(error))
      const reason = isOffline(error) ? new Error(OFFLINE) : known
      setState((s) => ({ running: s.running - 1, error: reason }))
      return false
    }
  }
  return { run, pending: state.running > 0, error: state.error }
}

export namespace useChange {
  export interface Result<V> {
    /** Makes the change. Resolves to whether it was made, and never rejects. */
    run: (vars: V) => Promise<boolean>
    /** One of this component's changes has no answer yet. */
    pending: boolean
    /** Why the last one failed, until the next. */
    error: Error | null
  }
}
