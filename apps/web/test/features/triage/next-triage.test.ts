import type { Snapshot, Triage } from '@circi/api'
import { describe, expect, it } from 'vitest'

import {
  readWorkspaceItemId,
  triageItemLink,
  workspaceItemId,
  workspaceItemLink,
} from '#features/triage/api.ts'
import { missingShards, shardNames } from '#features/triage/failure.ts'
import { frames } from '#features/triage/film.ts'

const BUILD = { branch: 'main', status: 'complete', createdAt: '2026-11-08T10:00:00.000Z' } as const

const entry = (number: number, sha256: string): Snapshot.History['default'][number] => ({
  build: { ...BUILD, number, reviewStatus: 'approved' },
  status: null,
  approvedBy: null,
  image: { sha256, width: 4, height: 3, thumbnail: null },
})
const notes = (...args: Parameters<typeof frames>) => frames(...args).map((f) => f.note)

describe('the ID of an item in the whole workspace', () => {
  const item: Triage.Item = {
    kind: 'flaky',
    key: 'home / hero',
    snapshotName: 'home / hero',
    project: { slug: 'web', name: 'Web' },
    build: { ...BUILD, number: 12, commitSha: 'abc' },
    assignee: null,
    snoozedUntil: null,
    snoozeKind: null,
    snoozed: false,
    history: [],
    reason: null,
    error: null,
    blocking: 0,
  }

  it('names its project, and reads back', () => {
    const id = workspaceItemId(item)
    expect(id).toBe('web/flaky:home / hero')
    expect(readWorkspaceItemId(id)).toEqual({ project: 'web', item: 'flaky:home / hero' })
  })

  it.each([undefined, '', 'flaky'])('is none for %s', (id) => {
    expect(readWorkspaceItemId(id)).toBeUndefined()
  })

  it('a link keeps the find text', () => {
    expect(workspaceItemLink('acme', item, 'he').search).toEqual({
      item: 'web/flaky:home / hero',
      q: 'he',
    })
    expect(triageItemLink('acme', item).search).toEqual({ item: 'flaky:home / hero' })
  })
})

describe("a flaky item's commits", () => {
  const history = [
    { number: 1, changed: false },
    { number: 2, changed: true },
    { number: 3, changed: true },
    { number: 4, changed: true },
  ]

  it('says which earlier image came back', () => {
    const images = [entry(1, 'a'), entry(2, 'b'), entry(3, 'a'), entry(4, 'a')]
    // The server said #4 changed; its image is the same.
    expect(notes(history, images)).toEqual(['same', 'new image', 'back to #1', 'same'])
  })

  it('goes by what the server said where the images are missing', () => {
    expect(notes(history, [])).toEqual(['same', 'new image', 'new image', 'new image'])
  })
})

describe('the message of a build whose shards never came', () => {
  it('names them', () => {
    expect(missingShards('Timed out waiting for 2 of 3 shard(s): shard 2, 3. Retry.')).toEqual({
      total: 3,
      missing: [2, 3],
    })
    expect(missingShards('Timed out waiting for 30 of 40 shard(s).')).toEqual({
      total: 40,
      missing: [],
    })
  })
  it('is none of any other', () => {
    expect(missingShards('The disk is full')).toBeUndefined()
    expect(missingShards(null)).toBeUndefined()
  })
  it('reads as words', () => {
    expect([[], [2], [1, 2, 3]].map(shardNames)).toEqual([
      'the missing shards',
      'shard 2',
      'shards 1, 2 and 3',
    ])
  })
})
