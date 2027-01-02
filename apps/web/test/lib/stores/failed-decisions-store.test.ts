import { afterEach, describe, expect, it } from 'vitest'

import { forgetLazyStores } from '#lib/forget-private.ts'
import { useFailedDecisionsStore } from '#lib/stores/failed-decisions-store.ts'

const store = () => useFailedDecisionsStore.getState()
const approve = (names: string[], build = 'acme/web/7') => ({
  build,
  names,
  decision: 'approved' as const,
})
const failed = () => store().failed.map((f) => [f.decision, f.names])

afterEach(() => store().reset())

describe('the decisions that were not saved', () => {
  it('keeps one that failed, with what the screenshot was', () => {
    const turns = store().begin('acme/web/7', { home: 'pending' })
    store().end(approve(['home']), turns, false)
    expect(store().failed).toMatchObject([{ names: ['home'], before: { home: 'pending' } }])
  })

  it('forgets one that the same screenshot was decided again after', () => {
    const first = store().begin('acme/web/7', { home: 'pending', about: 'pending' })
    const second = store().begin('acme/web/7', { home: 'approved here' })
    store().end({ ...approve(['home']), decision: 'rejected' }, second, true)
    store().end(approve(['home', 'about']), first, false)
    expect(failed()).toEqual([['approved', ['about']]])
  })

  it('drops a failed one as soon as a newer one is sent', () => {
    store().end(approve(['home']), store().begin('acme/web/7', { home: 'pending' }), false)
    store().begin('acme/web/7', { home: 'pending' })
    expect(failed()).toEqual([])
  })

  it('remembers what the screenshot was before both, when both failed', () => {
    const first = store().begin('acme/web/7', { home: 'pending' })
    const second = store().begin('acme/web/7', { home: 'approved here' })
    store().end(approve(['home']), first, false)
    store().end({ ...approve(['home']), decision: 'rejected' }, second, false)
    expect(store().failed).toMatchObject([{ decision: 'rejected', before: { home: 'pending' } }])
  })

  it('tells builds apart, and forgets them at sign-out', () => {
    store().end(approve(['home']), store().begin('acme/web/7', { home: 'pending' }), false)
    store().begin('acme/web/8', { home: 'pending' })
    expect(failed()).toHaveLength(1)
    forgetLazyStores()
    expect(failed()).toEqual([])
  })
})
