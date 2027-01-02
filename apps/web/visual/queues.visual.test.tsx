// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/inter'
// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/libre-franklin'
// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/anybody/standard.css'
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
import { type Scene, scenes } from './queue-scenes.ts'

/**
 * The next design's queues and reports (the design switch on): Inbox, Reviews, Triage and Insights
 * in every state, on a desktop, a tablet and a phone, in both color schemes.
 */
const VIEWPORTS = { desktop: [1440, 900], tablet: [820, 1100], phone: [390, 844] } as const
const DEVICES = ['desktop', 'tablet', 'phone'] as const
const MODES = ['light', 'dark'] as const

beforeEach(() => {
  fixedClock()
})

async function open(scene: Scene, device: keyof typeof VIEWPORTS, mode: 'light' | 'dark') {
  const unanswered: string[] = []
  fakeFetch(scene.routes(), (call: FakeRequest) => {
    unanswered.push(`${call.method} ${call.href}`)
    return undefined
  })
  const router = createAppRouter({
    history: createMemoryHistory({ initialEntries: [scene.url] }),
  })
  const [width, height] = VIEWPORTS[device]
  const { queryClient } = await renderPage(null, {
    router,
    mode,
    design: 'next',
    viewport: [width, height],
  })
  const shows = (device === 'phone' ? scene.phoneShows : undefined) ?? scene.shows
  await expect.poll(() => document.body.textContent, { timeout: 5_000 }).toContain(shows)
  // Out of the way: in the middle it would hover a screenshot.
  await userEvent.hover(document.documentElement, { position: { x: 1, y: 1 } })
  // A scene that loads for ever has requests that never end.
  if (!scene.loads) await settled(queryClient)
  if (scene.press) await userEvent.keyboard(scene.press.keys)
  await expect.poll(() => document.body.textContent).toContain(scene.press?.shows ?? shows)
  await drawn()
  if (!scene.loads) await settled(queryClient)
  expect(unanswered).toEqual([])
}

describe.each(Object.entries(scenes))('queues/%s', (name, scene) => {
  describe.each(DEVICES)('%s', (device) => {
    it.each(MODES)('%s', async (mode) => {
      await open(scene, device, mode)
      await expect(page).toMatchScreenshot(`queues ${name}/${device}/${mode}`)
    })
  })
})
