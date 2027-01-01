// The fonts and the base styles the dashboard loads (main.tsx, boot.ts): the pages must not fall
// back to a system font.
// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/inter'
// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/libre-franklin'
// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/jetbrains-mono'
// oxlint-disable-next-line import/no-unassigned-import
import '@circi/ui/global.css'
import { createMemoryHistory } from '@tanstack/react-router'
import { beforeEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { createAppRouter } from '#app/router.tsx'
import { fixedClock } from '#test/support/clock.ts'
import { type FakeRequest, fakeFetch } from '#test/support/fetch.ts'
import { renderPage } from '#test/support/render.tsx'
import { settled } from '#test/support/settled.ts'

import { drawn } from './drawn.ts'
import { nextRoutes } from './next-data.ts'

/**
 * The next design's shell (the design switch on) around today's pages: every area with its drawer,
 * on a desktop, a tablet and a phone, in both color schemes. Below 1024px the drawer lies over the
 * page, so there each area has a second picture with it open.
 */
const AREAS = {
  home: { url: '/', shows: 'Web App' },
  builds: { url: '/acme/web', shows: 'feature/checkout' },
  build: { url: '/acme/web/builds/7', shows: 'checkout / payment' },
  inbox: { url: '/inbox?item=n1', shows: 'Grace' },
  reviews: { url: '/workspaces/acme/reviews?review=r5', shows: 'feature/checkout' },
  triage: { url: '/workspaces/acme/triage', shows: 'home / hero' },
  insights: { url: '/workspaces/acme/insights', shows: 'Ada Lovelace' },
  settings: { url: '/acme/web/settings/general', shows: 'Default branch' },
}

const VIEWPORTS = {
  desktop: [1440, 900],
  tablet: [820, 1100],
  small: [800, 1000],
  phone: [390, 844],
} as const
const DEVICES = ['desktop', 'tablet', 'phone'] as const
const MODES = ['light', 'dark'] as const

beforeEach(() => {
  fixedClock()
})

async function open(
  url: string,
  shows: string,
  device: keyof typeof VIEWPORTS,
  mode: 'light' | 'dark',
) {
  const unanswered: string[] = []
  fakeFetch(nextRoutes(), (call: FakeRequest) => {
    unanswered.push(`${call.method} ${call.href}`)
    return undefined
  })
  const [width, height] = VIEWPORTS[device]
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [url] }) })
  const { queryClient } = await renderPage(null, {
    router,
    mode,
    design: 'next',
    viewport: [width, height],
  })
  await expect.poll(() => document.body.textContent).toContain(shows)
  const ready = async () => {
    await settled(queryClient)
    await drawn()
    await settled(queryClient)
    expect(unanswered).toEqual([])
  }
  // The pointer of the test before must not leave a button looking hovered.
  await userEvent.unhover(document.body)
  await ready()
  return ready
}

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
      const ready = await open('/acme/web', 'feature/checkout', device, mode)
      if (device === 'phone') {
        await page.getByRole('button', { name: 'More' }).click()
        await page.getByRole('menuitem', { name: 'Search' }).click()
      } else await page.getByRole('button', { name: 'Search', exact: true }).click()
      await ready()
      await expect(page).toMatchScreenshot(`next search/${device}/${mode}`)
    })
  })
})
