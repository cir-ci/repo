import { beforeEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { buildsServer } from '#test/features/builds/next/fake-builds.ts'
import { fixedClock } from '#test/support/clock.ts'
import { json } from '#test/support/fetch.ts'

import { DEVICES, MODES, openNext } from './open-next.tsx'

/** The next design's list of builds, in every state it has. `next/builds` has the plain one. */
const LIST = '/acme/web'
const ROW = 'Redesign the checkout'

beforeEach(() => {
  fixedClock()
})

const key = (keys: string) => userEvent.keyboard(keys)
const nothing = buildsServer({ builds: [] })
const COUNTS = 'GET /api/workspaces/acme/builds/counts'
const BUILDS = 'GET /api/projects/acme/web'
const empty = { [BUILDS]: nothing.project, [COUNTS]: nothing.counts }

interface State {
  url?: string
  shows?: string
  routes?: Record<string, unknown>
  /** What to do once the list is there. */
  act?: () => Promise<void>
  /** Its answer never comes. */
  loading?: boolean
  /** A phone has no such state. */
  notOnPhone?: boolean
}

const STATES: Record<string, State> = {
  peek: { act: () => key('jjj '), notOnPhone: true },
  selected: { act: () => key('jjxjx'), notOnPhone: true },
  filtered: { url: `${LIST}?state=review&branch=feature/checkout`, shows: 'feature/checkout' },
  'add a filter': { act: () => key('f') },
  display: { act: () => key('{Shift>}v{/Shift}') },
  folded: {
    act: () => page.getByRole('button', { name: /^Needs review/ }).click(),
  },
  loading: {
    shows: 'Web App',
    routes: { [BUILDS]: () => new Promise(() => {}), [COUNTS]: () => new Promise(() => {}) },
    loading: true,
  },
  empty: { shows: 'No builds yet', routes: empty },
  'no match': { url: `${LIST}?q=nothing`, shows: 'nothing' },
  failed: {
    shows: 'Try again',
    routes: {
      [BUILDS]: () => json({ error: 'Down' }, 500),
      [COUNTS]: () => json({ error: 'Down' }, 500),
    },
  },
}

describe.each(Object.entries(STATES))('next/builds/%s', (name, state) => {
  describe.each(DEVICES)('%s', (device) => {
    it.each(MODES)('%s', async (mode) => {
      if (state.notOnPhone && device === 'phone') return
      const ready = await openNext(
        state.url ?? LIST,
        state.shows ?? ROW,
        device,
        mode,
        state.routes ?? {},
        !state.loading,
      )
      await state.act?.()
      await ready()
      await expect(page).toMatchScreenshot(`next builds, ${name}/${device}/${mode}`)
    })
  })
})
