import type { PersistedClient, Persister } from '@tanstack/query-persist-client-core'

import { type DehydratedQuery, parseStoredQuery, pickForStorage } from '#lib/persist-policy.ts'

/** Where the records go: a key-value store, all of a save's changes at once. */
export interface RecordStorage {
  entries: () => Promise<[key: string, value: unknown][]>
  write: (puts: [key: string, value: string][], removals: string[]) => Promise<void>
}

export interface RecordOptions {
  /** One person's cache: every record's key starts with it. */
  owner: string
  /** The build that writes: another build's records are dropped when read. */
  buster: string
  storage: RecordStorage
  /** The least time between two saves, in milliseconds. */
  throttleMs: number
  now?: () => number
}

/** What this page knows of a stored query, so an unchanged one is neither measured nor written again. */
interface Known {
  updatedAt: number
  size: number
}

/**
 * Keeps the query cache as one record per query. A save turns only the queries fetched (or
 * changed) since the last one into text, on the main thread, however much else is cached: a large
 * build that was opened an hour ago costs nothing. What is kept is `persist-policy.ts`'s choice.
 */
export function createQueryRecords({
  owner,
  buster,
  storage,
  throttleMs,
  now = Date.now,
}: RecordOptions): Persister {
  const keyOf = (query: Pick<DehydratedQuery, 'queryHash'>) => `${owner}:${query.queryHash}`
  const known = new Map<string, Known>()
  let latest: PersistedClient | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let lastSave = Number.NEGATIVE_INFINITY
  let writing = Promise.resolve()

  const save = async (client: PersistedClient) => {
    const texts = new Map<string, string>()
    const sizeOf = (query: DehydratedQuery) => {
      const key = keyOf(query)
      const before = known.get(key)
      if (before?.updatedAt === query.state.dataUpdatedAt) return before.size
      const text = texts.get(key) ?? JSON.stringify({ buster, query })
      texts.set(key, text)
      return text.length
    }
    const kept = new Map<string, Known>()
    for (const query of pickForStorage(client.clientState.queries, { now: now(), sizeOf })) {
      kept.set(keyOf(query), { updatedAt: query.state.dataUpdatedAt, size: sizeOf(query) })
    }
    // Only this page's own records go: another tab of the same person has its own queries.
    const removals = [...known.keys()].filter((key) => !kept.has(key))
    const puts = [...texts].filter(([key]) => kept.has(key))
    if (puts.length > 0 || removals.length > 0) await storage.write(puts, removals)
    known.clear()
    for (const [key, value] of kept) known.set(key, value)
  }

  const flush = () => {
    timer = undefined
    lastSave = Date.now()
    const client = latest
    if (!client) return
    // One after the other; a save that fails (storage is full) is tried again with the next change.
    writing = writing.then(() => save(client)).catch(() => undefined)
  }

  return {
    persistClient: (client) => {
      latest = client
      timer ??= setTimeout(flush, Math.max(0, lastSave + throttleMs - Date.now()))
    },
    restoreClient: async () => {
      const stored = (await storage.entries()).filter(
        // The key without a query is the one text everything was kept in before.
        ([key]) => key === owner || key.startsWith(`${owner}:`),
      )
      const found = stored.flatMap(([key, value]) => {
        const record = typeof value === 'string' ? parseStoredQuery(value) : undefined
        return record?.buster === buster && key === keyOf(record.query)
          ? [{ key, query: record.query, size: String(value).length }]
          : []
      })
      const sizes = new Map(found.map((f) => [f.query, f.size]))
      const queries = pickForStorage(
        found.map((f) => f.query),
        { now: now(), sizeOf: (query) => sizes.get(query) ?? 0 },
      )
      for (const query of queries) {
        known.set(keyOf(query), {
          updatedAt: query.state.dataUpdatedAt,
          size: sizes.get(query) ?? 0,
        })
      }
      const removals = stored.map(([key]) => key).filter((key) => !known.has(key))
      if (removals.length > 0) await storage.write([], removals)
      if (queries.length === 0) return undefined
      return { timestamp: now(), buster, clientState: { mutations: [], queries } }
    },
    removeClient: async () => {
      const keys = (await storage.entries()).map(([key]) => key)
      known.clear()
      await storage.write(
        [],
        keys.filter((key) => key === owner || key.startsWith(`${owner}:`)),
      )
    },
  }
}
