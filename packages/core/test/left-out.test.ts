import { describe, expect, it } from 'vitest'

import { whyLeftOut } from '#src/index.ts'

const deciding = { userId: 'ann', decision: 'approved' as const }
const by = (userId: string | null, decision: 'approved' | 'rejected' = 'rejected', id = 'r1') => ({
  id,
  userId,
  decision,
})

describe('whyLeftOut', () => {
  it.each([
    ['the same comparison without a decision', { comparison: 'c1', decision: null }, undefined],
    ['what nobody said they saw', undefined, 'not_seen'],
    ['another comparison', { comparison: 'c0', decision: null }, 'compared_again'],
    ['a decision that is gone', { comparison: 'c1', decision: 'r1' }, 'decided_since'],
    ['an own decision still on its way', { comparison: 'c1' }, undefined],
  ])('%s', (_, seen, why) => {
    expect(whyLeftOut({ seen, now: { comparison: 'c1', decision: undefined }, deciding })).toBe(why)
  })

  it('leaves out what has nothing to decide any more', () => {
    const seen = { comparison: 'c1', decision: null }
    expect(whyLeftOut({ seen, now: undefined, deciding })).toBe('compared_again')
  })

  it.each([
    ['the decision they saw', 'r1', by('bob'), undefined],
    ['a newer one', 'r0', by('bob'), 'decided_since'],
    ['a first one since', null, by('bob'), 'decided_since'],
    ['an automatic one since', null, by(null, 'approved'), 'decided_since'],
    ["somebody else's over their own on its way", undefined, by('bob'), 'decided_since'],
    ['their own on its way', undefined, by('ann'), undefined],
    ['their own from elsewhere that says otherwise', null, by('ann'), 'decided_since'],
    ['the same answer sent twice', null, by('ann', 'approved'), undefined],
  ])('%s', (_, decision, current, why) => {
    const now = { comparison: 'c1', decision: current }
    expect(whyLeftOut({ seen: { comparison: 'c1', decision }, now, deciding })).toBe(why)
  })

  it('takes no automatic decision for its own', () => {
    const now = { comparison: 'c1', decision: by(null, 'approved') }
    const seen = { comparison: 'c1' }
    expect(whyLeftOut({ seen, now, deciding: { ...deciding, userId: null } })).toBe('decided_since')
  })
})
