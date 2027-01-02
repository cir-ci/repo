// The fonts and the base styles the dashboard loads (main.tsx, boot.ts): the pages must not fall
// back to a system font.
// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/anybody/standard.css'
// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/inter'
// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/libre-franklin'
// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/jetbrains-mono'
// oxlint-disable-next-line import/no-unassigned-import
import '@circi/ui/global.css'
import { createMemoryHistory } from '@tanstack/react-router'
import { expect } from 'vitest'
import { userEvent } from 'vitest/browser'

import { createAppRouter } from '#app/router.tsx'
import { type FakeRequest, fakeFetch } from '#test/support/fetch.ts'
import { renderPage } from '#test/support/render.tsx'
import { settled } from '#test/support/settled.ts'

import { drawn } from './drawn.ts'
import { nextRoutes } from './next-data.ts'

export const VIEWPORTS = {
  desktop: [1440, 900],
  tablet: [820, 1100],
  small: [800, 1000],
  phone: [390, 844],
} as const
export type Device = keyof typeof VIEWPORTS
export const DEVICES = ['desktop', 'tablet', 'phone'] as const
export const MODES = ['light', 'dark'] as const

/**
 * The app with the design switch on at `url`, ready for its picture once `shows` is there and
 * everything has loaded. Call what it returns after each step that changes the page. `routes`
 * replaces answers of `nextRoutes`; a request nothing answers fails the test.
 */
export async function openNext(
  url: string,
  shows: string,
  device: Device,
  mode: (typeof MODES)[number],
  routes: Record<string, unknown> = {},
  /** `false` for a page that is still loading: something never arrives; `'no-images'`: they don't. */
  arrives: boolean | 'no-images' = true,
) {
  const unanswered: string[] = []
  fakeFetch({ ...nextRoutes(), ...routes }, (call: FakeRequest) => {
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
    if (arrives) await settled(queryClient)
    await (arrives === 'no-images' ? document.fonts.ready : drawn())
    if (arrives) await settled(queryClient)
    expect(unanswered).toEqual([])
  }
  // The pointer of the test before must not leave a button looking hovered.
  await userEvent.unhover(document.body)
  await ready()
  return ready
}
