import { onlineManager, QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it } from 'vitest'

import { createMutationCache } from '#lib/mutation-cache.ts'
import { patchOf } from '#lib/optimistic.ts'
import { forgetPendingChanges } from '#lib/pending-changes.ts'
import { useToastStore } from '#lib/stores/toast-store.ts'
import { type Change, runChange } from '#lib/use-change.ts'

const KEY = ['inbox', 'for-you']
const list = (queryClient: QueryClient) => queryClient.getQueryData<string[]>(KEY)
const messages = () => useToastStore.getState().toasts.map((t) => t.message)
/** Lets every promise already settled run its callbacks. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

/** A server that answers when told to, and the change that removes an item from its list. */
function setup(over: Partial<Change<string, { undo: null }>> = {}) {
  const queryClient = new QueryClient({ mutationCache: createMutationCache() })
  queryClient.setQueryData(KEY, ['a', 'b', 'c'])
  const sent: string[] = []
  const answers = new Map<string, { resolve: () => void; reject: () => void }>()
  const remove: Change<string, { undo: null }> = {
    what: 'remove it',
    send: (id) => {
      sent.push(id)
      return new Promise((resolve, reject) => {
        answers.set(id, {
          resolve: () => resolve({ undo: null }),
          reject: () => reject(new Error('Not allowed')),
        })
      })
    },
    patches: (id) => [patchOf<string[]>(['inbox'], (items) => items.filter((i) => i !== id))],
    refresh: () => [['inbox']],
    said: (_answer, id) => ({ message: `Removed ${id}` }),
    ...over,
  }
  return {
    queryClient,
    sent,
    run: (id: string) => runChange(queryClient, remove, id).catch(() => 'refused'),
    resolve: async (id: string) => {
      answers.get(id)?.resolve()
      await flush()
    },
    reject: async (id: string) => {
      answers.get(id)?.reject()
      await flush()
    },
  }
}

afterEach(() => useToastStore.getState().reset())

describe('runChange', () => {
  it('changes the cache in the same step, before anything is awaited', () => {
    const { queryClient, run } = setup()
    void run('b')
    expect(list(queryClient)).toEqual(['a', 'c'])
  })

  it('lets changes overlap, and toasts each one', async () => {
    const { queryClient, run, resolve, sent } = setup()
    void run('a')
    void run('b')
    await flush()
    expect(sent).toEqual(['a', 'b'])
    expect(list(queryClient)).toEqual(['c'])
    await resolve('b')
    await resolve('a')
    expect(messages()).toEqual(['Removed b', 'Removed a'])
  })

  it('takes out only the change that failed, whichever came first', async () => {
    const { queryClient, run, resolve, reject } = setup()
    void run('a')
    void run('b')
    await flush()
    await reject('a')
    expect(list(queryClient)).toEqual(['a', 'c'])
    expect(messages()).toEqual(["Couldn't remove it: Not allowed"])
    await resolve('b')
    expect(list(queryClient)).toEqual(['a', 'c'])
  })

  it('keeps a change that already succeeded when a later one fails', async () => {
    const { queryClient, run, resolve, reject } = setup()
    void run('a')
    void run('b')
    await flush()
    await resolve('a')
    await reject('b')
    expect(list(queryClient)).toEqual(['b', 'c'])
  })

  it("applies the changes under way to a refetch that doesn't know them yet", async () => {
    const { queryClient, run, resolve } = setup()
    void run('a')
    await queryClient.fetchQuery({
      queryKey: KEY,
      queryFn: () => ['a', 'b', 'c', 'd'],
      staleTime: 0,
    })
    expect(list(queryClient)).toEqual(['b', 'c', 'd'])
    await resolve('a')
    expect(list(queryClient)).toEqual(['b', 'c', 'd'])
  })

  it('believes a refetch asked for after the answer, even while another change is under way', async () => {
    const { queryClient, run, resolve } = setup()
    void run('a')
    void run('b')
    await flush()
    await resolve('a')
    // "a" was put back (its Undo) before this was asked.
    await queryClient.fetchQuery({ queryKey: KEY, queryFn: () => ['a', 'b', 'c'], staleTime: 0 })
    expect(list(queryClient)).toEqual(['a', 'c'])
  })

  it('refetches once, when the last of them has its answer', async () => {
    const { queryClient, run, resolve, reject } = setup()
    const stale = () => queryClient.getQueryState(KEY)?.isInvalidated
    void run('a')
    void run('b')
    await flush()
    await resolve('a')
    expect(stale()).toBe(false)
    await reject('b')
    expect(stale()).toBe(true)
  })

  it('sends changes of one queue in order, each after the one before it, whether or not that failed', async () => {
    const { queryClient, run, resolve, reject, sent } = setup({ queue: () => 'one' })
    void run('a')
    void run('b')
    void run('c')
    await flush()
    expect(list(queryClient)).toEqual([])
    expect(sent).toEqual(['a'])
    await reject('a')
    expect(sent).toEqual(['a', 'b'])
    await resolve('b')
    expect(sent).toEqual(['a', 'b', 'c'])
  })
})

it('says so at once when there is no connection, instead of looking saved', async () => {
  const { queryClient, run, reject, sent } = setup()
  onlineManager.setOnline(false)
  try {
    void run('a')
    await flush()
    expect(sent).toEqual(['a'])
    await reject('a')
    expect(list(queryClient)).toEqual(['a', 'b', 'c'])
    expect(messages()).toHaveLength(1)
  } finally {
    onlineManager.setOnline(true)
  }
})

it('forgets the changes under way when the person leaves', async () => {
  const { queryClient, run, resolve } = setup()
  void run('a')
  await flush()
  queryClient.getMutationCache().clear()
  forgetPendingChanges(queryClient)
  // The next person's list isn't touched by the last one's changes, before or after the answer.
  queryClient.setQueryData(KEY, ['a', 'b'])
  expect(list(queryClient)).toEqual(['a', 'b'])
  await resolve('a')
  expect(list(queryClient)).toEqual(['a', 'b'])
  expect(messages()).toEqual([])
})
