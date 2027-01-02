import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { LOOK_MS } from '#features/builds/next/review/use-looked.ts'
import { useNextReviewStore } from '#lib/stores/next-review-store.ts'
import { fixedClock } from '#test/support/clock.ts'

import {
  arriving,
  BUILD,
  buildRoutes,
  longPage,
  lostBaseline,
  lowChange,
  overtakenRoutes,
  refused,
  REVIEW,
  reviewedBuild,
  unchangedBuild,
  unreadable,
} from './next-build.ts'
import { DEVICES, MODES, openNext } from './open-next.tsx'

/** The next design's review of a build, in every state it has. */
const URL = '/acme/web/builds/7'
const SHOT = 'checkout / payment'

beforeEach(() => {
  fixedClock()
})
afterEach(() => {
  vi.restoreAllMocks()
  useNextReviewStore.getState().reset()
})

const key = (keys: string) => userEvent.keyboard(keys)
const shows = (text: string) =>
  expect.poll(() => document.body.textContent, { timeout: 5000 }).toContain(text)

interface State {
  url?: string
  shows?: string
  routes?: () => Record<string, unknown>
  before?: () => void
  act?: () => Promise<void>
  /** Its answer never comes. */
  loading?: boolean
  /** Its images are still on their way when the picture is taken. */
  slow?: boolean
  /** A phone has no such state. */
  notOnPhone?: boolean
}

const STATES: Record<string, State> = {
  'side by side': {},
  diff: { act: () => key('2') },
  slider: { act: () => key('3') },
  baseline: { act: () => page.getByRole('button', { name: 'Flip to the baseline' }).click() },
  area: { act: () => key('n') },
  zoomed: { act: () => key('zn') },
  details: { act: () => key('i') },
  comments: { act: () => key('c') },
  activity: { url: `${URL}?tab=activity`, shows: 'Activity' },
  'all comments': { url: `${URL}?tab=comments`, shows: 'Is the wider button on purpose?' },
  reject: { act: () => key('r') },
  place: { act: () => key('p') },
  'approve all': { act: () => key('{Shift>}a{/Shift}') },
  names: {
    act: () => page.getByRole('button', { name: 'Screenshot names' }).click(),
    notOnPhone: true,
  },
  menu: {
    act: () => page.getByRole('button', { name: 'More actions', exact: true }).first().click(),
  },
  unchanged: { url: `${URL}?shot=pricing`, shows: 'Same as the baseline' },
  added: { url: `${URL}?shot=checkout%20%2F%20receipt`, shows: 'There is no baseline yet' },
  removed: { url: `${URL}?shot=checkout%20%2F%20legacy`, shows: "didn't upload it" },
  approved: { url: `${URL}?shot=home%20%2F%20hero`, shows: 'by Grace Hopper' },
  rejected: { url: `${URL}?shot=home%20%2F%20footer`, shows: 'by Grace Hopper' },
  decided: {
    act: async () => {
      await key('a')
      await shows('Undo')
    },
  },
  'all reviewed': {
    routes: () => buildRoutes(reviewedBuild({}, { diffs: reviewedBuild().diffs.slice(0, 1) })),
    act: async () => {
      await key('a')
      await shows('1 reviewed')
    },
  },
  'not saved': {
    routes: () => ({ ...buildRoutes(), [REVIEW]: refused('Down for a moment') }),
    act: async () => {
      await key('a')
      await shows('Not saved')
    },
  },
  'changed since': {
    routes: overtakenRoutes,
    act: async () => {
      await key('a')
      await shows('was rejected by Grace Hopper')
    },
  },
  'image loading': {
    routes: () => buildRoutes(arriving('never')),
    slow: true,
    act: () => shows('Loading…'),
  },
  'image lost': {
    routes: () => buildRoutes(arriving('broken')),
    loading: true,
    act: () => shows("Couldn't load this build's image."),
  },
  'approve unseen': {
    routes: () => buildRoutes(arriving('broken')),
    loading: true,
    act: async () => {
      await shows("Couldn't load this build's image.")
      await key('a')
    },
  },
  'low change': { routes: () => buildRoutes(lowChange()) },
  'baseline lost': {
    url: `${URL}?mode=diff`,
    routes: () => buildRoutes(lostBaseline()),
    act: () => shows("Couldn't load the baseline."),
  },
  'no changes': { shows: 'pricing', routes: () => buildRoutes(unchangedBuild()) },
  'approve build': {
    shows: 'pricing',
    routes: () => buildRoutes(unchangedBuild()),
    act: () => key('{Shift>}a{/Shift}'),
  },
  'long page': { routes: () => buildRoutes(longPage()) },
  offline: {
    before: () => void vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false),
  },
  'undo too late': {
    routes: () => ({
      ...buildRoutes(),
      'POST /api/projects/acme/web/undo/undo-1': refused(
        'Someone has decided this again since',
        409,
      ),
    }),
    act: async () => {
      await key('a')
      await page.getByRole('button', { name: 'Undo', exact: true }).click()
      await shows('decided this again since')
    },
  },
  unreadable: {
    url: `${URL}?shot=broken`,
    shows: "Couldn't read broken",
    routes: () => buildRoutes(unreadable()),
  },
  failed: {
    shows: 'This build failed',
    routes: () =>
      buildRoutes(
        reviewedBuild(
          { status: 'error', conclusion: null, errorMessage: 'The upload stopped after 12 files.' },
          { diffs: [] },
        ),
      ),
  },
  expired: {
    shows: 'This build has expired',
    routes: () => buildRoutes(reviewedBuild({ status: 'expired' }, { diffs: [] })),
  },
  processing: {
    shows: 'Redesign',
    routes: () =>
      buildRoutes(reviewedBuild({ status: 'processing', conclusion: null }, { diffs: [] })),
  },
  empty: {
    shows: 'No screenshots in this build',
    routes: () => buildRoutes(reviewedBuild({}, { diffs: [] })),
  },
  loading: {
    shows: 'Build #7',
    routes: () => ({ ...buildRoutes(), [BUILD]: () => new Promise(() => {}) }),
    loading: true,
  },
  error: {
    shows: 'Try again',
    routes: () => ({ ...buildRoutes(), [BUILD]: refused('Down', 500) }),
  },
}

describe.each(Object.entries(STATES))('next/build/%s', (name, state) => {
  describe.each(DEVICES)('%s', (device) => {
    it.each(MODES)('%s', async (mode) => {
      if (state.notOnPhone && device === 'phone') return
      state.before?.()
      const ready = await openNext(
        state.url ?? URL,
        state.shows ?? SHOT,
        device,
        mode,
        (state.routes ?? buildRoutes)(),
        state.slow ? 'no-images' : !state.loading,
      )
      // A and R answer once the screenshot has been on screen for a moment.
      await new Promise((resolve) => setTimeout(resolve, LOOK_MS + 50))
      await state.act?.()
      await ready()
      await expect(page).toMatchScreenshot(`next build, ${name}/${device}/${mode}`)
    })
  })
})
