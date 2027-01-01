import { matchQuery, type Query, type QueryClient, type QueryKey } from '@tanstack/react-query'

import type { CachePatch } from './optimistic.ts'
import { invalidateAll } from './query-keys.ts'

/**
 * The changes on their way to the server, for one query client. Several can overlap (a reviewer
 * approves the next screenshot before the first answer), so the cache is kept as "what the server
 * last said" plus every change it may not know about yet:
 *
 * - `begin` shows a change at once, in the same step as the key press.
 * - A change that fails is taken out and the others stay, instead of the whole cache going back.
 * - A refetch that answers while changes are under way (a live event) gets them applied again, so
 *   a row that was just dismissed doesn't come back for a moment.
 * - What the changes touched is refetched once, when the last of them has an answer.
 *
 * The patches must be safe to apply twice: the server's answer may already hold the change.
 */
export function pendingChanges(queryClient: QueryClient): PendingChanges {
  const existing = clients.get(queryClient)
  if (existing) return existing
  const created = createPendingChanges(queryClient)
  clients.set(queryClient, created)
  return created
}

/** Forgets every change under way (the person left): no later answer touches the cache. */
export const forgetPendingChanges = (queryClient: QueryClient): void =>
  clients.get(queryClient)?.reset()

const clients = new WeakMap<QueryClient, PendingChanges>()

export interface PendingChanges {
  /** Shows a change; `refresh` is what to refetch once it has an answer. */
  begin: (patches: readonly CachePatch[], refresh: readonly QueryKey[]) => PendingChange
  reset: () => void
}

export interface PendingChange {
  /** False once everything was forgotten: whoever made it is no longer here. */
  live: () => boolean
  /** The server refused it, or couldn't be reached: takes it out of the cache. */
  fail: () => void
  /** It has its answer, good or bad. */
  settle: () => void
}

interface Entry {
  patches: readonly CachePatch[]
  /** When it got its answer (in `clock` steps); undefined while under way. */
  settledAt: number | undefined
}

/** What the server last said of a cached query, and when that was asked for (in `clock` steps). */
interface Base {
  key: QueryKey
  data: unknown
  askedAt: number
}

/**
 * Closing or reloading the tab would drop the changes that wait to be sent (a queue of decisions
 * on a slow connection), so the browser asks first while there are any.
 */
const askBeforeLeaving = (event: Event) => event.preventDefault()
function leaveGuard(on: boolean): void {
  if (typeof window === 'undefined') return
  if (on) window.addEventListener('beforeunload', askBeforeLeaving)
  else window.removeEventListener('beforeunload', askBeforeLeaving)
}

function createPendingChanges(queryClient: QueryClient): PendingChanges {
  const cache = queryClient.getQueryCache()
  let changes: Entry[] = []
  let stopWatching: (() => void) | undefined
  let clock = 0
  let resets = 0
  const bases = new Map<string, Base>()
  const askedAt = new Map<string, number>()
  const refreshes: QueryKey[] = []

  const touches = (change: Entry, query: Query) =>
    change.patches.some((p) => matchQuery({ queryKey: p.key }, query))

  /** Applies to `query` every change the server may not have known when it was asked at `asked`. */
  const reapply = (query: Query, asked: number) => {
    for (const change of changes) {
      if (change.settledAt !== undefined && change.settledAt <= asked) continue
      for (const patch of change.patches) {
        if (matchQuery({ queryKey: patch.key }, query)) patch.run(queryClient, query.queryKey)
      }
    }
  }

  const watch = () =>
    cache.subscribe((event) => {
      if (event.type !== 'updated') return
      const { query, action } = event
      if (action.type === 'fetch') {
        clock += 1
        askedAt.set(query.queryHash, clock)
      } else if (action.type === 'success' && !action.manual) {
        const asked = askedAt.get(query.queryHash) ?? 0
        bases.set(query.queryHash, {
          key: query.queryKey,
          data: query.state.data,
          askedAt: asked,
        })
        reapply(query, asked)
      }
    })

  const clear = () => {
    stopWatching?.()
    stopWatching = undefined
    leaveGuard(false)
    changes = []
    bases.clear()
    askedAt.clear()
  }

  const finish = () => {
    if (changes.some((c) => c.settledAt === undefined)) return
    clear()
    void invalidateAll(queryClient, ...refreshes.splice(0))
  }

  return {
    reset() {
      clear()
      refreshes.length = 0
      resets += 1
    },
    begin(patches, refresh) {
      stopWatching ??= watch()
      leaveGuard(true)
      const forgotten = resets
      const change: Entry = { patches, settledAt: undefined }
      // A fetch under way would answer without the change. Canceling puts the query back as it was
      // before the fetch, at once, so the patches below land on settled data.
      for (const patch of patches) void queryClient.cancelQueries({ queryKey: patch.key })
      for (const query of cache.getAll()) {
        if (query.state.data === undefined || bases.has(query.queryHash)) continue
        if (touches(change, query)) {
          bases.set(query.queryHash, { key: query.queryKey, data: query.state.data, askedAt: 0 })
        }
      }
      for (const patch of patches) patch.run(queryClient)
      changes.push(change)
      const live = () => forgotten === resets
      return {
        live,
        fail() {
          if (!live()) return
          changes = changes.filter((c) => c !== change)
          for (const [hash, base] of bases) {
            const query = cache.get(hash)
            if (!query || query.state.data === undefined || !touches(change, query)) continue
            queryClient.setQueryData(base.key, base.data)
            reapply(query, base.askedAt)
          }
        },
        settle() {
          // A failed one is out of `changes` already, and still has to be counted as answered.
          if (forgotten !== resets) return
          clock += 1
          change.settledAt = clock
          refreshes.push(...refresh)
          finish()
        },
      }
    },
  }
}
