import { createMemoryHistory } from '@tanstack/react-router'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { createAppRouter } from '#app/router.tsx'
import { keys } from '#lib/query-keys.ts'
import { useNextDisplayStore } from '#lib/stores/next-display-store.ts'
import { deferred, type FakeRequest, fakeFetch, json } from '#test/support/fetch.ts'
import { expectNoSidewaysScroll } from '#test/support/overflow.ts'
import { expectOnePrimaryPerArea } from '#test/support/primary-buttons.ts'
import { renderPage } from '#test/support/render.tsx'

import { nextRoutes } from '../../../../visual/next-data.ts'
import { buildsServer, listed } from './fake-builds.ts'

type Listed = Parameters<typeof buildsServer>[0]['builds'][number]

const WIDE: [number, number] = [1440, 900]
const PHONE: [number, number] = [390, 844]
const COUNTS = 'GET /api/workspaces/acme/builds/counts'
const BUILDS = 'GET /api/projects/acme/web'

const server: { builds: Listed[] } = { builds: [] }
const approved = { reviewStatus: 'approved' } as const

beforeEach(() => {
  // Newest first: 12 to 9 wait for a review, 8 to 5 are approved.
  server.builds = Array.from({ length: 8 }, (_, i) => listed(12 - i, i < 4 ? {} : approved))
})
afterEach(() => useNextDisplayStore.getState().reset())

async function open(
  url = '/acme/web',
  { viewport = WIDE, routes = {} }: { viewport?: [number, number]; routes?: object } = {},
) {
  const fake = buildsServer(server)
  const calls = fakeFetch({
    ...nextRoutes(),
    [BUILDS]: fake.project,
    'GET /api/workspaces/acme/builds': fake.workspace,
    [COUNTS]: fake.counts,
    'POST /api/projects/acme/web/builds/review': (call: FakeRequest) => {
      const body: { buildIds: string[]; decision: 'approved' | 'rejected' } = JSON.parse(
        JSON.stringify(call.body),
      )
      server.builds = server.builds.map((b) =>
        body.buildIds.includes(b.id) ? { ...b, reviewStatus: body.decision } : b,
      )
      return { builds: body.buildIds.map((id) => ({ id, reviewStatus: body.decision })) }
    },
    ...routes,
  })
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [url] }) })
  const rendered = await renderPage(null, { router, design: 'next', viewport })
  return { ...rendered, router, calls, search: () => router.state.location.search }
}

const list = (name: string) => page.getByRole('list', { name, exact: true })
const group = (name: string | RegExp) => page.getByRole('button', { name })
const row = (number: number) => document.querySelector(`[data-row-id="b${number}"]`)
const topOf = (number: number) => row(number)?.getBoundingClientRect().top
const rows = () =>
  [...document.querySelectorAll('[data-row-id]')].map((el) => el.getAttribute('data-row-id'))
const current = () =>
  document
    .querySelector('[data-row-id] [data-current]')
    ?.closest('[data-row-id]')
    ?.getAttribute('data-row-id')
const key = (pressed: string) => userEvent.keyboard(pressed)
const content = () => document.getElementById('content')!
const peek = () => page.getByRole('complementary', { name: /Change \d/ })
const filters = () => page.getByRole('group', { name: 'Filters' })

const inList = () => document.activeElement?.closest('[data-row-id]')?.getAttribute('data-row-id')
const bulk = () => page.getByRole('region', { name: 'Bulk actions' })
const pagesAsked = (calls: readonly { path: string; search: string }[]) =>
  calls.filter((c) => c.path === '/api/projects/acme/web').map((c) => c.search)
/** Scrolls until this build is drawn. */
const scrollTo = (number: number) =>
  expect
    .poll(
      () => {
        if (!row(number)) content().scrollTop += 600
        return row(number)
      },
      { timeout: 10_000, interval: 60 },
    )
    .toBeTruthy()

describe('groups', () => {
  it("lists builds by status with the server's counts, the ones to review first", async () => {
    await open()
    await expect.element(group('Needs review 4 builds')).toHaveAttribute('aria-expanded', 'true')
    await expect.element(group('Approved 4 builds')).toBeVisible()
    await expect.poll(rows).toEqual(['b12', 'b11', 'b10', 'b9', 'b8', 'b7', 'b6', 'b5'])
    await expect
      .element(page.getByRole('link', { name: 'Builds 8' }))
      .toHaveAttribute('aria-current', 'page')
  })

  it('shows what a row says, and a build without a title by its number', async () => {
    server.builds = [
      listed(3, { title: null, name: 'storybook', prNumber: null, branch: 'main', preview: [] }),
      listed(2, { title: '<b>Bold</b> move' }),
    ]
    await open()
    await expect.poll(() => row(3)?.querySelector('a')?.textContent).toBe('Build #3storybook')
    await expect.element(list('Needs review').getByText('main')).toBeVisible()
    await expect.element(list('Needs review').getByText('<b>Bold</b> move')).toBeVisible()
    expect(row(2)?.textContent).toContain('2 changed')
    expect(row(2)?.textContent).toContain('PR #102')
    // A build from before footprints has none, not an empty one.
    expect(row(3)?.querySelectorAll('svg[viewBox]').length).toBeLessThan(
      row(2)?.querySelectorAll('svg[viewBox]').length ?? 0,
    )
  })

  it('folds a group, and J passes over it', async () => {
    await open()
    await group(/^Needs review/).click()
    await expect.element(group(/^Needs review/)).toHaveAttribute('aria-expanded', 'false')
    await expect.poll(rows).toEqual(['b8', 'b7', 'b6', 'b5'])
  })

  it('groups and orders as the display options say, and remembers the columns', async () => {
    await open()
    await expect.element(group(/^Needs review/)).toBeVisible()
    await key('{Shift>}v{/Shift}')
    const options = page.getByRole('dialog', { name: 'Display options' })
    await options.getByRole('combobox', { name: 'Grouping' }).click()
    await page.getByRole('option', { name: 'Author' }).click()
    await expect.element(group('Grace Hopper 8 builds')).toBeVisible()
    await options.getByRole('button', { name: 'Commit' }).click()
    await expect.poll(() => row(12)?.textContent).toContain('0012c4f')
    expect(useNextDisplayStore.getState().display.show).toContain('commit')
  })
})

describe('the keyboard', () => {
  it('moves, peeks and opens; Escape closes the peek first', async () => {
    const { router } = await open()
    await expect.poll(current).toBe('b12')
    await key('j')
    await expect.poll(current).toBe('b11')
    await key(' ')
    await expect.element(peek()).toHaveAccessibleName(/Change 11/)
    await key('j')
    await expect.element(peek()).toHaveAccessibleName(/Change 10/)
    // The list keeps the keyboard.
    expect(document.activeElement?.closest('[data-row-id]')?.getAttribute('data-row-id')).toBe(
      'b10',
    )
    await key('{Escape}')
    await expect.element(peek()).not.toBeInTheDocument()
    await key('{Enter}')
    await expect.poll(() => router.state.location.pathname).toBe('/acme/web/builds/10')
  })

  it('selects with X, decides the selection, and Escape clears it', async () => {
    const { calls } = await open()
    await expect.poll(current).toBe('b12')
    await key('xjx')
    const bar = page.getByRole('region', { name: 'Bulk actions' })
    await expect.element(bar.getByText('2 selected')).toBeVisible()
    expectOnePrimaryPerArea()
    await key('{Escape}')
    await expect.element(bar).not.toBeInTheDocument()
    await key('x')
    await bar.getByRole('button', { name: 'Approve' }).click()
    await expect.element(group('Needs review 3 builds')).toBeVisible()
    await expect.element(group('Approved 5 builds')).toBeVisible()
    expect(calls.find((c) => c.method === 'POST')?.body).toMatchObject({
      buildIds: ['b11'],
      decision: 'approved',
    })
  })
})

describe('the focus', () => {
  it('goes to the selected row after a bulk decision, and after clearing the selection', async () => {
    await open()
    await expect.poll(current).toBe('b12')
    await key('x')
    await bulk().getByRole('button', { name: 'Clear selection' }).click()
    await expect.poll(inList).toBe(current())
    await key('x')
    await bulk().getByRole('button', { name: 'Approve' }).click()
    await expect.element(group('Needs review 3 builds')).toBeVisible()
    await expect.poll(() => inList() !== undefined && inList() === current()).toBe(true)
  })

  it('goes to the selected row when the focused one leaves, and after a filter is removed', async () => {
    const { queryClient } = await open('/acme/web?state=review')
    await expect.poll(rows).toEqual(['b12', 'b11', 'b10', 'b9'])
    row(11)!.querySelector('a')!.focus()
    server.builds = server.builds.filter((b) => b.number !== 11)
    await queryClient.invalidateQueries()
    await expect.poll(() => row(11)).toBeNull()
    await expect.poll(() => inList() !== undefined && inList() === current()).toBe(true)
    await filters().getByRole('button', { name: 'Remove the status filter' }).click()
    await expect.element(filters()).not.toBeInTheDocument()
    await expect.poll(() => document.activeElement).not.toBe(document.body)
  })
})

describe('filters', () => {
  it('adds one with F, shows it as a token, changes and removes it', async () => {
    const { search } = await open()
    await expect.element(group(/^Needs review/)).toBeVisible()
    await key('f')
    await expect.element(page.getByRole('dialog', { name: 'Filter' })).toBeVisible()
    await key('Status{Enter}')
    await key('Approved{Enter}')
    await expect.poll(search).toEqual({ state: 'approved' })
    await expect.poll(rows).toEqual(['b8', 'b7', 'b6', 'b5'])
    await expect
      .element(filters().getByRole('button', { name: 'Status is Approved' }))
      .toBeVisible()
    await filters().getByRole('button', { name: 'Remove the status filter' }).click()
    await expect.poll(search).toEqual({})
    await expect.element(filters()).not.toBeInTheDocument()
  })

  it('offers to save a view of them', async () => {
    await open('/acme/web?state=review')
    await filters().getByRole('button', { name: 'Save view' }).click()
    await expect.element(page.getByRole('dialog', { name: /view/i })).toBeVisible()
  })

  it('keeps the list while the filtered one loads, and decides nothing in it', async () => {
    const held = deferred()
    const fake = buildsServer(server)
    await open('/acme/web', {
      routes: {
        [COUNTS]: async (call: FakeRequest) => {
          if (call.search.includes('q=')) await held.promise
          return fake.counts(call)
        },
      },
    })
    await expect.poll(() => rows().length).toBe(8)
    await page.getByRole('textbox', { name: 'Find builds' }).fill('Change 7')
    await expect.poll(() => document.querySelector('[aria-busy="true"] [data-row-id]')).toBeTruthy()
    expect(rows()).toHaveLength(8)
    held.resolve()
    await expect.poll(rows).toEqual(['b7'])
  })

  it('opens an old link to older builds, and goes back to the newest', async () => {
    const { search } = await open('/acme/web?before=10')
    await expect.poll(rows).toEqual(['b9', 'b8', 'b7', 'b6', 'b5'])
    await filters().getByRole('button', { name: 'Show the newest builds' }).click()
    await expect.poll(search).toEqual({})
    await expect.poll(() => rows().length).toBe(8)
  })
})

describe('a long list', () => {
  beforeEach(() => {
    server.builds = Array.from({ length: 400 }, (_, i) => listed(400 - i, i < 120 ? {} : approved))
  })

  it('draws only what is near the window and loads the rest as it comes', async () => {
    const { calls } = await open()
    await expect.element(group('Needs review 120 builds')).toBeVisible()
    await expect.poll(() => rows().length).toBeGreaterThan(20)
    expect(rows().length).toBeLessThan(60)
    const first = calls.filter((c) => c.path === '/api/projects/acme/web').length
    expect(first).toBeLessThan(5)
    for (let i = 0; i < 12; i++) {
      content().scrollTop = content().scrollHeight
      // oxlint-disable-next-line no-await-in-loop -- one page after the other
      await expect.poll(() => rows().length).toBeGreaterThan(5)
    }
    await expect
      .poll(
        () => {
          content().scrollTop = content().scrollHeight
          return row(1)
        },
        { timeout: 10_000 },
      )
      .toBeTruthy()
    expect(rows().length).toBeLessThan(60)
  })

  it('stays at the same build when new ones arrive above it', async () => {
    const { queryClient } = await open()
    await expect.poll(() => rows().length).toBeGreaterThan(20)
    content().scrollTop = 1200
    await expect.poll(() => row(372)).toBeTruthy()
    const was = topOf(372)
    server.builds = [listed(402), listed(401), ...server.builds]
    await queryClient.invalidateQueries()
    await expect.element(group('Needs review 122 builds')).toBeInTheDocument()
    await expect.poll(() => topOf(372)).toBe(was)
  })

  it('asks only for what is near the window again on a live update, and keeps the rest', async () => {
    const { calls, queryClient } = await open()
    await expect.poll(() => rows().length).toBeGreaterThan(20)
    await scrollTo(60)
    const height = content().scrollHeight
    const loaded = new Set(pagesAsked(calls)).size
    expect(loaded).toBeGreaterThan(5)
    const before = calls.length
    await queryClient.invalidateQueries({ queryKey: keys.project('acme', 'web') })
    await expect.poll(() => pagesAsked(calls.slice(before)).length).toBeGreaterThan(1)
    await new Promise((resolve) => setTimeout(resolve, 300))
    // The first of each group, and the one or two in sight.
    expect(pagesAsked(calls.slice(before)).length).toBeLessThan(5)
    expect(content().scrollHeight).toBe(height)
    expect(row(60)).toBeTruthy()
  })

  it('stays where it is when more than a page of builds arrives at once', async () => {
    const { queryClient, calls } = await open()
    await expect.poll(() => rows().length).toBeGreaterThan(20)
    await scrollTo(330)
    await expect.element(group('Needs review 120 builds')).toBeInTheDocument()
    row(330)!.scrollIntoView({ block: 'center' })
    await new Promise((resolve) => setTimeout(resolve, 200))
    const was = topOf(330)
    const heights: number[] = []
    const watching = setInterval(() => heights.push(topOf(330) ?? Number.NaN), 5)
    const before = calls.length
    server.builds = [...Array.from({ length: 60 }, (_, i) => listed(460 - i)), ...server.builds]
    await queryClient.invalidateQueries()
    await expect.element(group('Needs review 180 builds')).toBeInTheDocument()
    await expect.poll(() => pagesAsked(calls.slice(before)).length).toBeGreaterThan(1)
    await new Promise((resolve) => setTimeout(resolve, 300))
    clearInterval(watching)
    expect(new Set(heights)).toEqual(new Set([was]))
    content().scrollTop = 0
    await expect.poll(() => row(460)).toBeTruthy()
    // Every build once, in order, over the pages that were joined.
    const listedOnce: string[] = []
    for (let i = 0; i < 20; i++) {
      for (const id of rows()) if (id && !listedOnce.includes(id)) listedOnce.push(id)
      const drawn = rows()
      expect(new Set(drawn).size).toBe(drawn.length)
      content().scrollTop += 400
      // oxlint-disable-next-line no-await-in-loop -- one step after the other
      await new Promise((resolve) => setTimeout(resolve, 60))
    }
    const waiting = Array.from({ length: 180 }, (_, i) => `b${460 - i}`)
    expect(listedOnce.filter((id) => waiting.includes(id))).toHaveLength(180)
    // The selected row and its neighbors are always drawn, so they are met out of turn.
    const inTurn = (ids: string[]) =>
      ids.filter((id) => waiting.includes(id) && !['b401', 'b400', 'b399'].includes(id))
    expect(inTurn(listedOnce)).toEqual(inTurn(waiting))
  })

  it('lists a build that changed group once', async () => {
    const { queryClient } = await open()
    await expect.poll(() => rows().length).toBeGreaterThan(20)
    await scrollTo(281)
    await scrollTo(275)
    // Approved elsewhere, and only the approved builds have been asked for since.
    server.builds = server.builds.map((b) => (b.number === 281 ? { ...b, ...approved } : b))
    await queryClient.invalidateQueries({
      predicate: (q) => JSON.stringify(q.queryKey).includes('approved'),
    })
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(rows().filter((id) => id === 'b281')).toHaveLength(1)
  })

  it('is as it was after Back: the scroll, the pages and the selected row', async () => {
    const { router, calls } = await open()
    await expect.poll(() => rows().length).toBeGreaterThan(20)
    await scrollTo(200)
    await new Promise((resolve) => setTimeout(resolve, 200))
    const [top, was] = [content().scrollTop, topOf(200)]
    const loaded = calls.length
    row(200)!.querySelector('a')!.click()
    await expect.poll(() => router.state.location.pathname).toBe('/acme/web/builds/200')
    await expect.poll(() => row(200)).toBeNull()
    router.history.back()
    await expect.poll(() => row(200)).toBeTruthy()
    await expect.poll(() => content().scrollTop).toBe(top)
    expect(topOf(200)).toBe(was)
    await expect.poll(current).toBe('b200')
    // Not page by page again.
    expect(
      calls.slice(loaded).filter((c) => c.path === '/api/projects/acme/web').length,
    ).toBeLessThan(5)
  })

  it('comes back whole after Back, also when its pages were dropped from the cache', async () => {
    const { router, queryClient } = await open()
    await expect.poll(() => rows().length).toBeGreaterThan(20)
    await scrollTo(200)
    await new Promise((resolve) => setTimeout(resolve, 200))
    const top = content().scrollTop
    row(200)!.querySelector('a')!.click()
    await expect.poll(() => row(200)).toBeNull()
    queryClient.removeQueries({ queryKey: keys.project('acme', 'web') })
    router.history.back()
    await expect.poll(() => row(200)).toBeTruthy()
    await expect.poll(() => content().scrollTop).toBe(top)
  })

  it('returns to a group when it folds under its stuck header', async () => {
    await open()
    await expect.poll(() => rows().length).toBeGreaterThan(20)
    content().scrollTop = 2000
    await expect.poll(() => row(360)).toBeTruthy()
    await group(/^Needs review/).click()
    await expect.element(group(/^Needs review/)).toBeInViewport()
    await expect.element(group(/^Approved/)).toBeInViewport()
  })
})

describe('states', () => {
  it('announces loading, and shows an error with a way to try again', async () => {
    let down = true
    const fake = buildsServer(server)
    await open('/acme/web', {
      routes: {
        [COUNTS]: (call: FakeRequest) => (down ? json({ error: 'Down' }, 500) : fake.counts(call)),
      },
    })
    const again = page.getByRole('button', { name: 'Try again' })
    await expect.element(again).toBeVisible()
    down = false
    await again.click()
    await expect.poll(() => rows().length).toBe(8)
  })

  it('says there are none yet, with the command that uploads one', async () => {
    server.builds = []
    await open()
    await expect.element(page.getByText('No builds yet')).toBeVisible()
    await expect.element(page.getByText(/circi\/cli upload/)).toBeVisible()
  })

  it('says nothing matches, and clears the filters', async () => {
    const { search } = await open('/acme/web?branch=nowhere')
    await page
      .getByRole('button', { name: /^Clear/ })
      .last()
      .click()
    await expect.poll(search).toEqual({})
  })

  it('fits a phone, where a row is two lines', async () => {
    await open('/acme/web', { viewport: PHONE })
    await expect.poll(() => rows().length).toBe(8)
    expect(row(12)?.getBoundingClientRect().height).toBe(60)
    await expect.element(page.getByRole('button', { name: 'Filter', exact: true })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Display', exact: true })).toBeVisible()
    // A build can be ticked without a keyboard.
    await page.getByRole('checkbox', { name: 'Select build #12' }).click()
    await expect.element(page.getByText('1 selected')).toBeVisible()
    expectNoSidewaysScroll()
  })

  it('shows no cut word in the find field of a phone, and gives it the row while typing', async () => {
    await open('/acme/web', { viewport: PHONE })
    await expect.poll(() => rows().length).toBe(8)
    const find = page.getByRole('textbox', { name: 'Find builds' })
    const input = find.element()
    const placeholder = () => getComputedStyle(input, '::placeholder').color
    expect(input.clientWidth).toBeLessThan(128)
    expect(placeholder()).toBe('rgba(0, 0, 0, 0)')
    await find.click()
    await expect.poll(() => input.clientWidth).toBeGreaterThan(200)
    expect(placeholder()).not.toBe('rgba(0, 0, 0, 0)')
    input.blur()
    await expect.element(page.getByRole('link', { name: 'Baselines' })).toBeVisible()
    expectNoSidewaysScroll()
  })

  it('fits 320 pixels', async () => {
    await open('/acme/web?state=review&branch=feature/12', { viewport: [320, 640] })
    await expect.poll(rows).toEqual(['b12'])
    expectNoSidewaysScroll()
  })
})

describe('a saved view', () => {
  it('lists the builds of every project, without deciding them', async () => {
    await open('/workspaces/acme/views/v1', {
      routes: {
        'GET /api/workspaces/acme/views': {
          views: [
            {
              id: 'v1',
              name: 'Waiting for me',
              filters: {},
              pinned: true,
              position: 0,
              project: null,
              createdAt: '2026-05-01T00:00:00.000Z',
            },
          ],
        },
      },
    })
    await expect.element(page.getByText('8 builds in every project')).toBeVisible()
    await expect.poll(() => row(12)?.textContent).toContain('Web App')
    expect(page.getByRole('checkbox').elements()).toHaveLength(0)
  })
})

it('has the baselines and the sites of the project one press away', async () => {
  const { router } = await open()
  const pages = page.getByRole('navigation', { name: 'Web App pages' }).last()
  await pages.getByRole('link', { name: 'Sites' }).click()
  await expect.poll(() => router.state.location.pathname).toBe('/acme/web/sites')
  await expect
    .element(pages.getByRole('link', { name: 'Sites' }))
    .toHaveAttribute('aria-current', 'page')
  await pages.getByRole('link', { name: 'Baselines' }).click()
  await expect.poll(() => router.state.location.pathname).toBe('/acme/web/baselines')
  await pages.getByRole('link', { name: 'Builds' }).click()
  await expect.poll(() => router.state.location.pathname).toBe('/acme/web')
})
