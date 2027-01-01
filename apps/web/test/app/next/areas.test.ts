import { describe, expect, it } from 'vitest'

import { areaOf, areaPath, drawerView } from '#app/next/areas.ts'

const nothing = {
  over: false,
  buildOpen: false,
  peek: undefined,
  sheet: undefined,
  search: false,
} as const

const at = (over: Partial<Parameters<typeof drawerView>[0]> = {}) =>
  drawerView({ size: 'wide', pathname: '/inbox', open: true, showing: nothing, ...over })

describe('areaOf', () => {
  it.each([
    ['/', 'home'],
    ['/acme/web', 'home'],
    ['/acme/web/builds/7', 'home'],
    ['/acme/web/baselines/checkout/pay', 'home'],
    ['/acme/web/sites', 'home'],
    ['/workspaces/acme/views/v1', 'home'],
    ['/inbox', 'inbox'],
    ['/workspaces/acme/reviews', 'reviews'],
    ['/acme/web/triage', 'triage'],
    ['/workspaces/acme/triage', 'triage'],
    ['/workspaces/acme/insights', 'insights'],
    ['/account/profile', 'settings'],
    ['/acme/web/settings/members', 'settings'],
    ['/workspaces/acme/settings', 'settings'],
    ['/instance/overview', 'settings'],
  ])('%s is in %s', (path, area) => {
    expect(areaOf(path)).toBe(area)
  })
})

describe('areaPath', () => {
  it('leads to the area in the open workspace', () => {
    expect(areaPath('triage', 'a b')).toBe('/workspaces/a%20b/triage')
    expect(areaPath('inbox', 'acme')).toBe('/inbox')
    expect(areaPath('home', 'acme')).toBe('/')
  })

  it('falls back to the projects without a workspace', () => {
    expect(areaPath('reviews')).toBe('/')
    expect(areaPath('inbox')).toBe('/inbox')
  })
})

describe('drawerView', () => {
  it("docks the page's drawer in a wide window, as the person left it", () => {
    expect(at()).toEqual({ mode: 'docked', area: 'inbox' })
    expect(at({ open: false })).toEqual({ mode: 'closed', area: 'inbox' })
  })

  it('starts a build without its drawer, whatever the person chose elsewhere', () => {
    const pathname = '/acme/web/builds/7'
    expect(at({ pathname }).mode).toBe('closed')
    expect(at({ pathname, showing: { ...nothing, buildOpen: true } }).mode).toBe('docked')
  })

  it('never docks in a narrow window: it opens over the page', () => {
    expect(at({ size: 'narrow' }).mode).toBe('closed')
    expect(at({ size: 'narrow', showing: { ...nothing, over: true } }).mode).toBe('over')
  })

  it('peeks at the area under the pointer, but not over a docked drawer', () => {
    const showing = { ...nothing, peek: 'reviews' } as const
    expect(at({ open: false, showing })).toEqual({ mode: 'peek', area: 'reviews' })
    expect(at({ showing })).toEqual({ mode: 'docked', area: 'inbox' })
  })

  it('search takes the place of the drawer, open or not', () => {
    const showing = { ...nothing, search: true }
    expect(at({ open: false, showing })).toEqual({ mode: 'docked', area: 'search' })
    expect(at({ size: 'narrow', showing })).toEqual({ mode: 'over', area: 'search' })
  })

  it('is a sheet on a phone, only when asked for', () => {
    expect(at({ size: 'phone' }).mode).toBe('closed')
    expect(at({ size: 'phone', showing: { ...nothing, sheet: 'triage' } })).toEqual({
      mode: 'sheet',
      area: 'triage',
    })
  })
})
