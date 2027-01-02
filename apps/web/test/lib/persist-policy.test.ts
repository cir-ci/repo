import type { PersistedClient } from '@tanstack/query-persist-client-core'
import { dehydrate, QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'

import {
  isExcluded,
  isPersistable,
  parseStoredQuery,
  PERSIST_MAX_AGE,
  pickForStorage,
} from '#lib/persist-policy.ts'
import { keys } from '#lib/query-keys.ts'

const NOW = 1_700_000_000_000

/** A stored cache holding these queries, built by the library's own `dehydrate` (so the shape is real). */
function client(
  entries: { key: unknown[]; updatedAt?: number; data?: unknown }[],
): PersistedClient {
  const queryClient = new QueryClient()
  for (const { key, updatedAt = NOW, data = { ok: true } } of entries) {
    queryClient.setQueryData(key, data, { updatedAt })
  }
  return {
    timestamp: NOW,
    buster: 'b1',
    clientState: dehydrate(queryClient, {
      shouldDehydrateQuery: () => true,
    }),
  }
}

describe('which queries are stored', () => {
  it('stores the read models and never a secret, an account page or a typed-ahead lookup', () => {
    expect(isPersistable(keys.inbox('for-you'))).toBe(true)
    expect(isPersistable(keys.build('acme', 'web', 3))).toBe(true)
    expect(isPersistable(keys.workspaceTriage('acme', 'open'))).toBe(true)
    expect(isPersistable(keys.viewCounts('acme'))).toBe(true)
    expect(isPersistable(keys.buildCounts('acme', 'web', 'status'))).toBe(true)
    expect(isPersistable(keys.project('acme', 'web'))).toBe(true)
    for (const key of [
      keys.token('acme', 'web'),
      keys.integrations('acme'),
      keys.setup(),
      keys.sessions(),
      keys.pushDevices(),
      keys.workspaceSso('acme'),
      keys.instanceSettings(),
      keys.instanceAccounts('x'),
      keys.search('acme', 'q'),
    ]) {
      expect(isPersistable(key)).toBe(false)
      expect(isExcluded(key)).toBe(true)
    }
  })

  it('stores a key it has never heard of nowhere', () => {
    expect(isPersistable(['brand-new-thing', 1])).toBe(false)
    expect(isPersistable([])).toBe(false)
    expect(isPersistable([{ not: 'a string' }])).toBe(false)
  })

  it('makes a decision about every key in query-keys.ts, so a new query is never stored by accident', () => {
    // Each key function called with strings (a prefix key, or all arguments): its first part
    // must be named as stored or as excluded in persist-policy.ts.
    const undecided = Object.entries(keys)
      .map(([name, fn]) => {
        const key: unknown = Reflect.apply(fn, undefined, ['a', 'b', 'c', 'd'])
        return [name, Array.isArray(key) ? key : []] as const
      })
      .filter(([, key]) => !isPersistable(key) && !isExcluded(key))
      .map(([name]) => name)
    expect(undecided).toEqual([])
  })
})

const sizeOf = (query: unknown) => JSON.stringify(query).length

describe('pickForStorage', () => {
  it('drops excluded keys and anything past the age', () => {
    const { queries } = client([
      { key: ['inbox', 'for-you'] },
      { key: ['token', 'acme', 'web'] },
      { key: ['build', 'acme', 'web', 1], updatedAt: NOW - PERSIST_MAX_AGE - 1 },
      { key: ['build', 'acme', 'web', 2], updatedAt: NOW - PERSIST_MAX_AGE },
    ]).clientState
    expect(pickForStorage(queries, { now: NOW, sizeOf }).map((q) => q.queryKey)).toEqual([
      ['inbox', 'for-you'],
      ['build', 'acme', 'web', 2],
    ])
  })

  it('keeps the newest data within the size budget and skips what does not fit', () => {
    const big = 'x'.repeat(400)
    const { queries } = client([
      { key: ['build', 'a', 'b', 1], updatedAt: NOW - 3000, data: big },
      { key: ['build', 'a', 'b', 2], updatedAt: NOW - 1000, data: big },
      { key: ['build', 'a', 'b', 3], updatedAt: NOW - 2000, data: big },
    ]).clientState
    // Room for two of the three entries (each about the same size).
    const kept = pickForStorage(queries, {
      now: NOW,
      sizeOf,
      maxChars: sizeOf(queries[0]) * 2 + 20,
    })
    expect(kept.map((q) => q.queryKey[3])).toEqual([2, 3])
  })
})

describe('parseStoredQuery', () => {
  it('reads what was written', () => {
    const query = client([{ key: ['inbox', 'for-you'] }]).clientState.queries[0]
    expect(parseStoredQuery(JSON.stringify({ buster: 'b', query }))?.query.queryKey).toEqual([
      'inbox',
      'for-you',
    ])
  })

  it('returns nothing for text that is not a stored query', () => {
    for (const text of [
      '',
      'not json',
      'null',
      '[]',
      '{}',
      '{"buster":"b","query":{"queryKey":1}}',
    ])
      expect(parseStoredQuery(text)).toBeUndefined()
  })
})
