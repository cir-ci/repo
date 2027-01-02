import { afterEach, describe, expect, it } from 'vitest'

import { forgetLazyStores } from '#lib/forget-private.ts'
import { useListPlaceStore } from '#lib/stores/list-place-store.ts'

const store = () => useListPlaceStore.getState()

afterEach(() => store().reset())

describe('the place in a list', () => {
  it('adds what is new to what was kept', () => {
    store().keep('web', { selected: 'b7' })
    store().keep('web', { pages: { review: 3 } })
    expect(store().places).toEqual({ web: { selected: 'b7', pages: { review: 3 } } })
  })

  it('keeps the ten lists used last', () => {
    for (let i = 0; i < 10; i++) store().keep(`list ${i}`, { selected: 'b1' })
    store().keep('list 0', { selected: 'b2' })
    store().keep('list 10', { selected: 'b1' })
    expect(Object.keys(store().places)).toHaveLength(10)
    expect(store().places).toHaveProperty(['list 0'])
    expect(store().places).not.toHaveProperty(['list 1'])
  })

  it('is forgotten at sign-out', () => {
    store().keep('web', { selected: 'b7' })
    forgetLazyStores()
    expect(store().places).toEqual({})
  })
})
