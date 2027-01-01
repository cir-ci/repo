import { describe, expect, it } from 'vitest'

import { follow, rebased } from '#lib/draft.ts'

const saved = { hours: '24', close: true, ids: ['a', 'b'] }

describe('follow', () => {
  it('keeps the edited fields and lets the others follow what is saved', () => {
    const draft = { ...saved, close: false }
    expect(follow(saved, draft, { hours: '48', close: true, ids: ['b'] })).toEqual({
      hours: '48',
      close: false,
      ids: ['b'],
    })
  })
  it('keeps an edit of a field someone else changed too', () => {
    expect(follow(saved, { ...saved, hours: '8' }, { ...saved, hours: '48' }).hours).toBe('8')
  })
  it('takes a list as one value', () => {
    const draft = { ...saved, ids: ['b', 'a'] }
    expect(follow(saved, draft, { ...saved, ids: ['a'] }).ids).toEqual(['b', 'a'])
  })
  it('follows field by field inside a group', () => {
    const base = { smtp: { host: 'a', port: 25 } }
    expect(
      follow(base, { smtp: { host: 'a', port: 587 } }, { smtp: { host: 'b', port: 25 } }),
    ).toEqual({ smtp: { host: 'b', port: 587 } })
  })
  it('keeps a value of another shape whole, like a new password', () => {
    type Secret = { mode: 'keep' } | { mode: 'replace'; value: string }
    const base: { password: Secret } = { password: { mode: 'keep' } }
    const draft: { password: Secret } = { password: { mode: 'replace', value: 's' } }
    expect(follow(base, draft, base)).toEqual(draft)
  })
})

describe('rebased', () => {
  it('is the same object while nothing saved has changed', () => {
    const draft = { base: saved, values: { ...saved, hours: '8' } }
    expect(rebased(draft, { ...saved, ids: ['a', 'b'] })).toBe(draft)
  })
  it('stops counting a field as edited once it is saved, so it follows the next change', () => {
    const mine = { base: saved, values: { ...saved, hours: '8' } }
    const once = rebased(mine, { ...saved, hours: '8' })
    expect(rebased(once, { ...saved, hours: '72' }).values.hours).toBe('72')
  })
})
