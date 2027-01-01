import type { PersistedClient } from '@tanstack/query-persist-client-core'
import { dehydrate, QueryClient } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createQueryRecords } from '#lib/query-records.ts'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

const setup = () => {
  const stored = new Map<string, unknown>()
  const writes: { puts: string[]; removals: string[] }[] = []
  const storage = {
    entries: () => Promise.resolve([...stored]),
    write: (puts: [string, string][], removals: string[]) => {
      writes.push({ puts: puts.map(([key]) => key), removals })
      for (const [key, value] of puts) stored.set(key, value)
      for (const key of removals) stored.delete(key)
      return Promise.resolve()
    },
  }
  const records = (buster = 'b1') =>
    createQueryRecords({ owner: 'user:u1', buster, storage, throttleMs: 2000 })
  return { stored, writes, records }
}

const snapshot = (queryClient: QueryClient): PersistedClient => ({
  timestamp: Date.now(),
  buster: 'b1',
  clientState: dehydrate(queryClient),
})
const keyOf = (queryKey: unknown[]) => `user:u1:${JSON.stringify(queryKey)}`

describe('createQueryRecords', () => {
  it('turns only what changed since the last save into text', async () => {
    const { writes, records } = setup()
    const persister = records()
    const queryClient = new QueryClient()
    // Counts how often the large build is turned into text.
    const serialized = vi.fn<() => string>(() => 'a large build')
    queryClient.setQueryData(['build', 'acme', 'web', 1], { toJSON: serialized })
    queryClient.setQueryData(['inbox', 'for-you'], { items: [1] })
    void persister.persistClient(snapshot(queryClient))
    await vi.advanceTimersByTimeAsync(2000)
    expect(serialized).toHaveBeenCalledTimes(1)
    expect(writes[0]?.puts).toHaveLength(2)

    queryClient.setQueryData(['inbox', 'for-you'], { items: [1, 2] })
    void persister.persistClient(snapshot(queryClient))
    await vi.advanceTimersByTimeAsync(2000)
    expect(serialized).toHaveBeenCalledTimes(1)
    expect(writes[1]).toEqual({ puts: [keyOf(['inbox', 'for-you'])], removals: [] })
  })

  it('saves at most once in the throttle time, with the newest data', async () => {
    const { stored, writes, records } = setup()
    const persister = records()
    const queryClient = new QueryClient()
    const change = (n: number) => {
      queryClient.setQueryData(['inbox', 'for-you'], { items: [n] })
      void persister.persistClient(snapshot(queryClient))
    }
    change(1)
    await vi.advanceTimersByTimeAsync(100)
    change(2)
    await vi.advanceTimersByTimeAsync(100)
    change(3)
    expect(writes).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(2000)
    expect(writes).toHaveLength(2)
    expect(stored.get(keyOf(['inbox', 'for-you']))).toContain('[3]')
  })

  it("removes a query that has left the cache, and leaves another tab's", async () => {
    const { stored, records } = setup()
    const persister = records()
    const queryClient = new QueryClient()
    stored.set(keyOf(['reviews']), 'written by another tab')
    queryClient.setQueryData(['inbox', 'for-you'], { items: [1] })
    void persister.persistClient(snapshot(queryClient))
    await vi.advanceTimersByTimeAsync(2000)
    queryClient.clear()
    void persister.persistClient(snapshot(queryClient))
    await vi.advanceTimersByTimeAsync(2000)
    expect([...stored.keys()]).toEqual([keyOf(['reviews'])])
  })

  it("restores this build's records, and deletes the rest", async () => {
    const { stored, records } = setup()
    const queryClient = new QueryClient()
    queryClient.setQueryData(['inbox', 'for-you'], { items: [1] })
    void records().persistClient(snapshot(queryClient))
    await vi.advanceTimersByTimeAsync(2000)
    stored.set(keyOf(['reviews']), 'not a record')
    stored.set('user:u1', 'the one text of an earlier version')
    stored.set('user:u12', 'someone else')
    const restored = await records().restoreClient()
    expect(restored?.clientState.queries.map((q) => q.queryKey)).toEqual([['inbox', 'for-you']])
    expect([...stored.keys()]).toEqual([keyOf(['inbox', 'for-you']), 'user:u12'])

    expect(await records('b2').restoreClient()).toBeUndefined()
    expect([...stored.keys()]).toEqual(['user:u12'])
  })
})
