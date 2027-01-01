import { beforeEach, describe, expect, it } from 'vitest'

import { DRAWER_KEY, forgetLazyStores, forgetters } from '#lib/forget-private.ts'
import { purgePersisted } from '#lib/query-persist.ts'
import { useDrawerStore } from '#lib/stores/drawer-store.ts'

const store = () => useDrawerStore.getState()

describe('the drawer store', () => {
  beforeEach(() => {
    store().setUser('ada')
  })

  it('keeps the width inside its limits', () => {
    store().setWidth(9999)
    expect(store().people['ada']?.width).toBe(400)
    store().setWidth(10)
    expect(store().people['ada']?.width).toBe(220)
  })

  it('closes what was open when somebody else signs in, and keeps what each set', () => {
    store().setOpen(false)
    store().show({ search: true, over: true })
    store().setUser('grace')
    expect(store()).toMatchObject({ user: 'grace', search: false, over: false })
    expect(store().people['ada']?.open).toBe(false)
    expect(store().people['grace']).toBeUndefined()
  })

  it('forgets the names of projects, not the layout', () => {
    store().setProject('acme/secret', true)
    store().setWidth(300)
    forgetLazyStores()
    expect(localStorage.getItem(DRAWER_KEY)).not.toContain('secret')
    expect(store().people['ada']?.width).toBe(300)
  })

  it('forgets them too when the store never loaded, and keeps the layout', () => {
    const people = { ada: { width: 288, open: false, sections: {}, projects: { 'acme/x': true } } }
    localStorage.setItem(DRAWER_KEY, JSON.stringify({ state: { people }, version: 0 }))
    const loaded = [...forgetters]
    forgetters.clear()
    forgetLazyStores()
    for (const forget of loaded) forgetters.add(forget)
    expect(JSON.parse(localStorage.getItem(DRAWER_KEY) ?? '').state.people).toEqual({
      ada: { width: 288, open: false, sections: {}, projects: {} },
    })
  })

  it('removes what it cannot read', () => {
    localStorage.setItem(DRAWER_KEY, 'acme/secret')
    const loaded = [...forgetters]
    forgetters.clear()
    forgetLazyStores()
    for (const forget of loaded) forgetters.add(forget)
    expect(localStorage.getItem(DRAWER_KEY)).toBeNull()
  })

  it('forgets them at sign-out', async () => {
    store().setProject('acme/secret', true)
    await purgePersisted()
    expect(localStorage.getItem(DRAWER_KEY)).not.toContain('secret')
    expect(store().people['ada']?.projects).toEqual({})
  })

  it("takes over another tab's change instead of writing its own old values back", async () => {
    store().setWidth(300)
    // The other tab closed the drawer.
    const people = { ada: { width: 300, open: false, sections: {}, projects: {} } }
    localStorage.setItem(DRAWER_KEY, JSON.stringify({ state: { people }, version: 0 }))
    window.dispatchEvent(new StorageEvent('storage', { key: DRAWER_KEY }))
    await expect.poll(() => store().people['ada']?.open).toBe(false)
    store().setWidth(320)
    expect(JSON.parse(localStorage.getItem(DRAWER_KEY) ?? '').state.people.ada).toMatchObject({
      width: 320,
      open: false,
    })
  })

  it('reads what the browser holds field by field: anything odd is the default', async () => {
    const people = {
      ada: { width: 'wide', open: false, sections: { views: false, odd: 3 }, projects: [] },
      grace: 7,
    }
    localStorage.setItem(DRAWER_KEY, JSON.stringify({ state: { people }, version: 0 }))
    await useDrawerStore.persist.rehydrate()
    expect(store().people['ada']).toEqual({
      width: 272,
      open: false,
      sections: { views: false },
      projects: {},
    })
    expect(store().people['grace']).toMatchObject({ width: 272, open: true })
  })

  it('starts fresh when what is stored is broken', async () => {
    localStorage.setItem(DRAWER_KEY, '{"state":{"people":[1]}}')
    await useDrawerStore.persist.rehydrate()
    expect(store().people).toEqual({})
  })
})
