import { afterEach, describe, expect, it, vi } from 'vitest'

import { useReplyStore } from '#features/inbox/reply-store.ts'
import { useReviewQueueStore } from '#lib/stores/review-queue-store.ts'
import { useSelectionStore } from '#lib/stores/selection-store.ts'

afterEach(() => {
  useReviewQueueStore.getState().reset()
  useSelectionStore.getState().setLeave(undefined)
})

describe('the queue a review was opened from', () => {
  it('is kept until the next one, and can be dropped', () => {
    const queue = { builds: [{ workspace: 'acme', project: 'web', number: 5 }], from: '/x' }
    useReviewQueueStore.getState().setQueue(queue)
    expect(useReviewQueueStore.getState().queue).toBe(queue)
    useReviewQueueStore.getState().reset()
    expect(useReviewQueueStore.getState().queue).toBeUndefined()
  })
})

describe("the page's own way to leave an item", () => {
  it('is there while the page is', () => {
    const leave = vi.fn<(id: string) => void>()
    useSelectionStore.getState().setLeave(leave)
    useSelectionStore.getState().leave?.('n1')
    expect(leave).toHaveBeenCalledWith('n1')
    useSelectionStore.getState().setLeave(undefined)
    expect(useSelectionStore.getState().leave).toBeUndefined()
  })
})

describe('replies being written', () => {
  afterEach(() => useReplyStore.getState().reset())

  it('stay until the server has them, and what was added since stays, too', () => {
    const { setDraft, start, finish } = useReplyStore.getState()
    setDraft('n1', 'Yes ')
    start('n1')
    finish('n1')
    expect(useReplyStore.getState()).toMatchObject({ drafts: { n1: 'Yes ' } })
    expect(useReplyStore.getState().sending.size).toBe(0)
    finish('n1', 'Yes')
    expect(useReplyStore.getState().drafts).toEqual({ n1: '' })
    setDraft('n1', 'Yes, and')
    finish('n1', 'Yes')
    expect(useReplyStore.getState().drafts).toEqual({ n1: 'Yes, and' })
  })
})
