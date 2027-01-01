// The fonts and the base styles the dashboard loads (main.tsx, boot.ts): the pages must not fall
// back to a system font.
// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/inter'
// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/jetbrains-mono'
// oxlint-disable-next-line import/no-unassigned-import
import '@circi/ui/global.css'
import { createMemoryHistory } from '@tanstack/react-router'
import { beforeEach, describe, expect, it } from 'vitest'
import { page } from 'vitest/browser'

import { createAppRouter } from '#app/router.tsx'
import { fixedClock } from '#test/support/clock.ts'
import { type FakeRequest, fakeFetch, getRoutes } from '#test/support/fetch.ts'
import { renderPage } from '#test/support/render.tsx'
import { settled } from '#test/support/settled.ts'

import { answers } from './data.ts'

/**
 * The dashboard's main pages, whole (sidebar included), over fixed data (`data.ts`) and a fixed
 * clock, in both color schemes, on a desktop and a phone. They say what a change of the design
 * system does to the real app (run with `pnpm test:visual:pages`; see visual/README.md).
 */
const PAGES = {
  'builds list': { url: '/acme/web', shows: 'feature/checkout' },
  'build review': { url: '/acme/web/builds/7', shows: 'checkout / payment' },
  inbox: { url: '/inbox?item=n1', shows: 'The logo moved' },
  reviews: { url: '/workspaces/acme/reviews', shows: 'feature/checkout' },
  triage: { url: '/acme/web/triage', shows: 'home / hero' },
  insights: { url: '/workspaces/acme/insights', shows: 'Ada Lovelace' },
  settings: { url: '/acme/web/settings', shows: 'CI token' },
  'settings form': { url: '/acme/web/settings/general', shows: 'Default branch' },
}

const VIEWPORTS = { desktop: [1280, 800], phone: [390, 844] } as const

/** A lazy picture the browser doesn't fetch yet, because nobody can see it. */
const isBelowTheFold = (img: HTMLImageElement) =>
  img.loading === 'lazy' && img.getBoundingClientRect().top > window.innerHeight

/** Everything a page draws after its data: fonts, pictures and the icons loaded on demand. */
async function drawn() {
  await document.fonts.ready
  await expect
    .poll(
      () =>
        [...document.images].every((img) => img.complete || isBelowTheFold(img)) &&
        [...document.querySelectorAll('[data-avatar-icon]')].every((box) =>
          box.querySelector('svg'),
        ),
      { timeout: 10_000 },
    )
    .toBe(true)
}

beforeEach(() => {
  fixedClock()
})

describe.each(Object.entries(PAGES))('%s', (name, { url, shows }) => {
  describe.each(['desktop', 'phone'] as const)('%s', (device) => {
    it.each(['light', 'dark'] as const)('%s', async (mode) => {
      const unanswered: string[] = []
      // The workspace opened last is saved as a page opens.
      const saved = { 'PUT /api/workspaces/acme/last-opened': {} }
      fakeFetch({ ...getRoutes(answers()), ...saved }, (call: FakeRequest) => {
        unanswered.push(`${call.method} ${call.href}`)
        return undefined
      })
      const [width, height] = VIEWPORTS[device]
      const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [url] }) })
      const { queryClient } = await renderPage(null, { router, mode, viewport: [width, height] })
      await expect.poll(() => document.body.textContent).toContain(shows)
      await settled(queryClient)
      await drawn()
      await settled(queryClient)
      // A page that got a 404 would show an error, and the picture would only prove that.
      expect(unanswered).toEqual([])
      await expect(page).toMatchScreenshot(`${name}/${device}/${mode}`)
    })
  })
})
