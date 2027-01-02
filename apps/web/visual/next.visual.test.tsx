import { beforeEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { fixedClock } from '#test/support/clock.ts'

import { DEVICES, MODES, openNext as open } from './open-next.tsx'

/**
 * The next design's shell (the design switch on) around today's pages: every area with its drawer,
 * on a desktop, a tablet and a phone, in both color schemes. Below 1024px the drawer lies over the
 * page, so there each area has a second picture with it open.
 */
const AREAS = {
  home: { url: '/', shows: 'Web App' },
  builds: { url: '/acme/web', shows: 'Redesign the checkout' },
  build: { url: '/acme/web/builds/7', shows: 'checkout / payment' },
  inbox: { url: '/inbox?item=n1', shows: 'Grace' },
  reviews: { url: '/workspaces/acme/reviews?review=r5', shows: 'feature/checkout' },
  triage: { url: '/workspaces/acme/triage', shows: 'home / hero' },
  insights: { url: '/workspaces/acme/insights', shows: 'Flakiest screenshots' },
  settings: { url: '/acme/web/settings/general', shows: 'Default branch' },
}

beforeEach(() => {
  fixedClock()
})

describe.each(Object.entries(AREAS))('next/%s', (name, { url, shows }) => {
  describe.each(DEVICES)('%s', (device) => {
    it.each(MODES)('%s', async (mode) => {
      const ready = await open(url, shows, device, mode)
      await expect(page).toMatchScreenshot(`next ${name}/${device}/${mode}`)
      if (device === 'desktop') return
      if (device === 'tablet') await page.getByRole('button', { name: 'Drawer' }).click()
      else if (name === 'insights' || name === 'settings') {
        await page.getByRole('button', { name: 'More' }).click()
        await page.getByRole('menuitem', { name: new RegExp(name, 'i') }).click()
      } else {
        const area = name === 'builds' || name === 'build' ? 'home' : name
        await userEvent.click(document.querySelector(`[data-area="${area}"]`)!)
      }
      await ready()
      await expect(page).toMatchScreenshot(`next ${name}, drawer/${device}/${mode}`)
    })
  })
})

/** Between the rail's layout (from 761px) and the pages' own (from 820px). */
describe('next/build at 800px', () => {
  it.each(MODES)('%s', async (mode) => {
    await open('/acme/web/builds/7', 'checkout / payment', 'small', mode)
    await expect(page).toMatchScreenshot(`next build/small/${mode}`)
  })
})

describe('next/search', () => {
  describe.each(DEVICES)('%s', (device) => {
    it.each(MODES)('%s', async (mode) => {
      const ready = await open('/acme/web', 'Redesign the checkout', device, mode)
      if (device === 'phone') {
        await page.getByRole('button', { name: 'More' }).click()
        await page.getByRole('menuitem', { name: 'Search' }).click()
      } else await page.getByRole('button', { name: 'Search', exact: true }).click()
      await ready()
      await expect(page).toMatchScreenshot(`next search/${device}/${mode}`)
    })
  })
})
