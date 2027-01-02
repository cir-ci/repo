import type { Build, Review } from '@circi/api'
import { describe, expect, it } from 'vitest'

import {
  leftOutNote,
  nothingDecided,
  savedNames,
  seenBuild,
  seenShots,
} from '#features/builds/api/index.ts'

const review = { decision: 'approved', reviewer: null, at: '', reason: null } as const
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only what is read
const shots = [
  { name: 'a', id: 'c1', review: null },
  { name: 'b', id: 'c2', review: { ...review, id: 'r2' } },
  { name: 'c', id: 'c3', review },
] as Build.DiffItem[]

const of = (reviewStatus: string, reviews: object[]) =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- only what is read
  seenBuild({ build: { completedAt: 'T', reviewStatus }, reviews } as unknown as Build.Detail)

describe('what the person saw', () => {
  it('names the comparison and the decision, except an own one that has no ID yet', () => {
    expect(seenShots(shots, ['a', 'b', 'c', 'gone'])).toEqual([
      { name: 'a', comparison: 'c1', decision: null },
      { name: 'b', comparison: 'c2', decision: 'r2' },
      { name: 'c', comparison: 'c3' },
    ])
  })

  it('takes the newest decision that the build still has', () => {
    const reviews = [
      { id: 'r3', state: 'rejected' },
      { id: 'r2', state: 'approved' },
      { id: 'r1', state: 'approved' },
    ]
    expect(of('pending', reviews)).toEqual({ completedAt: 'T', decision: null })
    expect(of('approved', reviews)).toEqual({ completedAt: 'T', decision: 'r2' })
    expect(of('approved', [])).toEqual({ completedAt: 'T' })
  })
})

const by = (name: string | null): Review.LeftOut => ({
  name: 'home',
  reason: 'decided_since',
  decision: { decision: 'rejected', by: name },
})

describe('what the toast says of what was left out', () => {
  const again: Review.LeftOut = { name: 'home', reason: 'compared_again', decision: null }
  it.each([
    [[again], ', but not home: it was compared again meanwhile'],
    [[by('Ada')], ', but not home: it was rejected by Ada meanwhile'],
    [[by(null)], ', but not home: it was rejected meanwhile'],
    [[{ ...by(null), decision: null }], ', but not home: it had its decision taken back meanwhile'],
    [[{ ...again, reason: 'not_seen' as const }], ', but not home: it is new'],
    [[again, by('Ada')], ', but not 2 others: they changed meanwhile'],
    [undefined, ''],
  ])('%j', (leftOut, note) => {
    expect(leftOutNote(leftOut ? { leftOut } : {})).toBe(note)
  })

  it('names the build when that was left out', () => {
    expect(nothingDecided('approved', [{ ...by('Ada'), name: null }], 7)).toBe(
      'Nothing approved: build #7 was rejected by Ada meanwhile',
    )
  })

  it('counts what was saved', () => {
    expect(savedNames(['home', 'b'], { leftOut: [again] })).toEqual(['b'])
    expect(savedNames(['home', 'b'], {})).toEqual(['home', 'b'])
  })
})
