import { describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { TriagePage } from '#features/triage/TriagePage.tsx'
import { PANES } from '#lib/panes.ts'
import { usePaneStore } from '#lib/stores/pane-store.ts'
import { expectEmptyState } from '#test/support/empty-state.ts'
import { fakeApi, fakeFetch, pending, type ReplyHandler } from '#test/support/fetch.ts'
import { pageHeader } from '#test/support/header.ts'
import { expectNoSidewaysScroll } from '#test/support/overflow.ts'
import { renderPage } from '#test/support/render.tsx'
import { expectLimitedToSpace, expectResize, parentOf } from '#test/support/resize.ts'
import { settled } from '#test/support/settled.ts'
import { openDialogs, toastNamed, toasts } from '#test/support/toast.ts'

const BASE = '/api/projects/acme/web'

const TWO_DAYS_AGO = new Date(Date.now() - 2 * 24 * 3600_000).toISOString()

/** Ten builds on main, oldest first; the screenshot changed in the even ones. */
const tenBuilds = Array.from({ length: 10 }, (_, i) => ({ number: 3 + i, changed: i % 2 === 1 }))

const item = (key: string, over: Record<string, unknown> = {}) => ({
  kind: 'flaky',
  key,
  snapshotName: key,
  project: { slug: 'web', name: 'Web' },
  build: {
    number: 12,
    branch: 'main',
    commitSha: 'abcdef1',
    status: 'complete',
    createdAt: TWO_DAYS_AGO,
  },
  assignee: null,
  snoozedUntil: null,
  snoozeKind: null,
  snoozed: false,
  history: [],
  reason: null,
  error: null,
  blocking: 0,
  ...over,
})

const queue = (items: unknown[], onTriage: { id: string; name: string } | null = null) => ({
  items,
  rotation: {
    members: onTriage ? [onTriage] : [],
    onTriage,
    until: onTriage ? '2026-11-16T12:00:00.000Z' : null,
  },
})

const history = {
  defaultBranch: 'main',
  default: [
    {
      build: {
        number: 12,
        branch: 'main',
        status: 'complete',
        reviewStatus: 'pending',
        createdAt: '2026-11-08T10:00:00.000Z',
      },
      status: 'changed',
      image: { sha256: 'abc', thumbnail: 'abc-t', width: 400, height: 300 },
    },
    {
      build: {
        number: 11,
        branch: 'main',
        status: 'complete',
        reviewStatus: 'approved',
        createdAt: '2026-11-07T10:00:00.000Z',
      },
      status: 'unchanged',
      image: { sha256: 'abd', thumbnail: null, width: 400, height: 300 },
    },
  ],
  branch: null,
}

const show = () =>
  renderPage(<TriagePage />, {
    route: '/$workspace/$project/triage',
    url: '/acme/web/triage',
    otherRoutes: ['/$workspace/$project/builds/$number', '/$workspace/$project/settings/reviews'],
    announcer: true,
  })

const items = () => [
  item('home', { history: tenBuilds, blocking: 2 }),
  item('pricing', { kind: 'no_baseline' }),
  item('build:9', {
    kind: 'failed',
    snapshotName: null,
    error: '2 files over the 25 MB limit',
    build: { ...item('x').build, number: 9, status: 'error' },
  }),
]

/** A server whose queue loses an item once it is acted on, as the real one does. */
const field = (body: unknown, key: string): unknown =>
  typeof body === 'object' && body !== null ? Reflect.get(body, key) : undefined

function server() {
  let current = items()
  /** The queue before each change, by the token its answer carried: what Undo puts back. */
  const before = new Map<string, typeof current>()
  const token = () => {
    const id = `t${before.size + 1}`
    before.set(id, current)
    return { id, expiresAt: '2099-01-01T00:00:00.000Z' }
  }
  const gone = (key: unknown) => {
    const undo = token()
    current = current.filter((i) => i.key !== key)
    return { body: { undo } }
  }
  const routes: Record<string, ReplyHandler> = {
    [`GET ${BASE}/triage`]: () => ({ body: queue(current) }),
    [`GET ${BASE}/snapshots/home/history`]: { body: history },
    [`GET ${BASE}/snapshots/pricing/history`]: { body: { ...history, default: [] } },
    [`POST ${BASE}/triage/dismiss`]: (body) => gone(field(body, 'key')),
    [`POST ${BASE}/triage/snooze`]: (body) => gone(field(body, 'key')),
    [`POST ${BASE}/triage/assign`]: () => ({ body: { undo: token() } }),
    [`POST ${BASE}/triage/rerun`]: (body) => {
      current = current.filter((i) => i.build.number !== field(body, 'number'))
      return { body: { build: { number: field(body, 'number'), status: 'processing' } } }
    },
  }
  for (const id of ['t1', 't2', 't3']) {
    routes[`POST ${BASE}/undo/${id}`] = () => {
      current = before.get(id) ?? current
      return { body: { undone: true } }
    }
  }
  return fakeApi(routes)
}

/** A queue of one flaky screenshot with the given reason. */
function flakyServer(reason: unknown) {
  return fakeApi({
    [`GET ${BASE}/triage`]: { body: queue([item('home', { history: tenBuilds, reason })]) },
    [`GET ${BASE}/snapshots/home/history`]: { body: history },
  })
}

/** The pane beside the list. */
const pane = () => page.getByRole('region', { name: 'Details' })

const at = (search: string) =>
  renderPage(<TriagePage />, {
    route: '/$workspace/$project/triage',
    url: `/acme/web/triage${search}`,
    otherRoutes: ['/$workspace/$project/builds/$number'],
    announcer: true,
  })
const snoozedGroup = () => page.getByRole('button', { name: /^Snoozed/ })
/** Opens the Snoozed group and selects its `billing` item. */
const selectBilling = async () => {
  await snoozedGroup().click()
  await page.getByRole('button', { name: /^Flaky, billing/ }).click()
  await expect.element(pane().getByRole('heading', { level: 3, name: 'billing' })).toBeVisible()
}

describe('TriagePage', () => {
  it('groups the queue under labelled lists with counts and names rows by kind and snapshot', async () => {
    server()
    await show()
    await expect.element(page.getByRole('heading', { name: /^Flaky/ })).toBeVisible()
    await expect.element(page.getByRole('list', { name: 'Flaky, 1 item' })).toBeVisible()
    await expect.element(page.getByRole('list', { name: 'No baseline, 1 item' })).toBeVisible()
    await expect.element(page.getByRole('list', { name: 'Failed, 1 item' })).toBeVisible()
    await expect.element(page.getByText('Flaky, home, build #12, main.')).toBeInTheDocument()
    expect(document.querySelector('svg[data-status="no-baseline"]')).not.toBeNull()
    expect(document.querySelector('svg[data-status="neutral"]')).toBeNull()
    await expect.element(page.getByRole('status').getByText('3', { exact: true })).toBeVisible()
  })

  it('shows the last 10 commits of a flaky screenshot as cells, the changed ones marked', async () => {
    server()
    await show()
    const film = page.getByRole('list', { name: 'Changed in 5 of the last 10 commits' })
    await expect.element(film).toBeVisible()
    expect(film.getByRole('listitem').elements()).toHaveLength(10)
    await expect
      .element(film.getByRole('link', { name: 'Open home in build #4, changed' }))
      .toHaveAttribute('href', '/acme/web/builds/4?shot=home')
    await expect
      .element(film.getByRole('link', { name: 'Open home in build #3, same' }))
      .toBeVisible()
    await expect.element(page.getByText('Last 10 commits on main')).toBeVisible()
    // The tilde has a visible legend.
    await expect.element(page.getByText('~ changed in that build')).toBeVisible()
    await expect.element(page.getByText('Where it changes')).toBeVisible()
  })

  it('says why each row is in the queue, how old it is, and who has it', async () => {
    fakeApi({
      [`GET ${BASE}/triage`]: {
        body: queue([
          item('home', {
            history: tenBuilds,
            reason: {
              kind: 'reruns_disagree',
              reruns: { build: 9, runs: 2, differing: 1, commits: 1 },
            },
          }),
          item('pricing', {
            kind: 'no_baseline',
            assignee: { id: 'u2', name: 'Grace', image: null },
          }),
          item('build:9', { kind: 'failed', snapshotName: null, error: 'Upload rejected' }),
        ]),
      },
    })
    await show()
    const flaky = page.getByRole('list', { name: 'Flaky, 1 item' })
    await expect.element(flaky.getByText('Differed across 2 runs of one commit')).toBeVisible()
    await expect.element(flaky.getByText('2d')).toBeVisible()
    await expect.element(flaky.getByRole('img', { name: 'Unassigned' })).toBeVisible()
    const none = page.getByRole('list', { name: 'No baseline, 1 item' })
    await expect.element(none.getByText('First seen in build #12')).toBeVisible()
    await expect.element(none.getByRole('img', { name: 'Grace' })).toBeVisible()
    await expect
      .element(page.getByRole('list', { name: 'Failed, 1 item' }).getByText('Upload rejected'))
      .toBeVisible()
  })

  it('reads the filmstrip with one history request, not one per build', async () => {
    const api = server()
    await show()
    await expect.element(page.getByRole('list', { name: /^Changed in/ })).toBeVisible()
    const paths = api.of('GET').map((c) => c.path)
    expect(paths.filter((p) => p.includes('/snapshots/'))).toEqual([
      `${BASE}/snapshots/home/history`,
    ])
    expect(paths.some((p) => p.includes('/builds/'))).toBe(false)
  })

  it('shows who is on triage this week', async () => {
    fakeApi({
      [`GET ${BASE}/triage`]: { body: queue([item('home')], { id: 'u2', name: 'Grace Hopper' }) },
    })
    await show()
    const chip = page.getByLabelText('On triage until Mon: Grace Hopper')
    await expect.element(chip).toBeVisible()
    // Neutral information: the neutral badge, not the accent (red) tint.
    expect(chip.element().closest('[data-tone]')?.getAttribute('data-tone')).toBe('neutral')
    // Settings is a closed area: no link from the triage page into the project's settings.
    expect(page.getByRole('link', { name: 'Rules' }).elements()).toHaveLength(0)
  })

  it('says triage is clear, centred in the content area, with the board copy and no find field', async () => {
    await page.viewport(1200, 800)
    fakeApi({ [`GET ${BASE}/triage`]: { body: queue([]) } })
    await show()
    const title = page.getByRole('heading', { name: 'Triage is clear' })
    // The icon is the approved glyph (a 32px filled circle), and the block sits in the middle of the page.
    const root = await expectEmptyState('Triage is clear', {
      body: 'Flaky screenshots, missing baselines and failed builds on the default branch appear here.',
      tone: 'success',
      centred: true,
    })
    expect(root.querySelector('svg[data-status="approved"]')).not.toBeNull()
    const box = title.element().getBoundingClientRect()
    const main =
      title.element().closest('main')?.getBoundingClientRect() ?? new DOMRect(0, 0, 1200, 800)
    expect(Math.abs(box.left + box.width / 2 - (main.left + main.width / 2))).toBeLessThan(24)
    expect(box.top).toBeGreaterThan(main.top + 80)
    // The find field stays where it is, so nothing moves when items arrive; with none, it is off.
    await expect.element(page.getByRole('textbox', { name: 'Find triage items' })).toBeDisabled()
  })

  it('finds items by screenshot, build or kind, keeps the text in the address and says when nothing matches', async () => {
    server()
    const { router } = await show()
    const find = page.getByRole('textbox', { name: 'Find triage items' })
    await expect.element(find).toHaveAttribute('placeholder', 'Find triage items')
    await userEvent.fill(find, 'pric')
    await expect.element(page.getByRole('list', { name: 'No baseline, 1 item' })).toBeVisible()
    await expect.element(page.getByRole('heading', { name: /^Flaky/ })).not.toBeInTheDocument()
    await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ q: 'pric' }))
    await userEvent.fill(find, '#9')
    await expect.element(page.getByRole('list', { name: 'Failed, 1 item' })).toBeVisible()
    await userEvent.fill(find, 'zzz')
    await expectEmptyState('No triage item matches “zzz”', { action: 'Clear search' })
    await page.getByRole('button', { name: 'Clear search' }).click()
    await expect.element(find).toHaveValue('')
    await userEvent.fill(find, 'zzz')
    await userEvent.keyboard('{Escape}')
    await expect.element(find).toHaveValue('')
    await expect.element(page.getByRole('list', { name: 'Flaky, 1 item' })).toBeVisible()
  })

  it('opens with the item of the address selected', async () => {
    server()
    await renderPage(<TriagePage />, {
      route: '/$workspace/$project/triage',
      url: '/acme/web/triage?item=no_baseline%3Apricing',
      otherRoutes: ['/$workspace/$project/builds/$number', '/$workspace/$project/settings/reviews'],
      announcer: true,
    })
    await expect.element(pane().getByRole('heading', { name: 'pricing' })).toBeVisible()
  })

  describe('snoozed items', () => {
    const SNOOZED_UNTIL = new Date(Date.now() + 2 * 24 * 3600_000).toISOString()
    const withSnoozedItem = () =>
      fakeApi({
        [`GET ${BASE}/triage`]: {
          body: queue([
            ...items(),
            item('billing', {
              snoozed: true,
              snoozeKind: 'next_week',
              snoozedUntil: SNOOZED_UNTIL,
            }),
          ]),
        },
        [`GET ${BASE}/snapshots/home/history`]: { body: history },
        [`GET ${BASE}/snapshots/billing/history`]: { body: history },
      })

    it('keeps them in a closed Snoozed group with its count, out of the queue count', async () => {
      withSnoozedItem()
      await show()
      await expect.element(snoozedGroup()).toHaveAttribute('aria-expanded', 'false')
      await expect.element(snoozedGroup()).toHaveTextContent('Snoozed1')
      await expect
        .element(page.getByText('Snoozed until', { exact: false }))
        .not.toBeInTheDocument()
      await expect.element(page.getByRole('status').getByText('3', { exact: true })).toBeVisible()
      await userEvent.keyboard('j')
      await userEvent.keyboard('j')
      await userEvent.keyboard('j')
      await expect
        .element(pane().getByRole('heading', { level: 3 }))
        .toHaveTextContent('Build #9 failed')
    })

    it('opens to rows saying when they wake, which can be selected, and J reaches them', async () => {
      withSnoozedItem()
      await show()
      await snoozedGroup().click()
      await expect.element(snoozedGroup()).toHaveAttribute('aria-expanded', 'true')
      const wake = new Date(SNOOZED_UNTIL).toLocaleDateString('en', { weekday: 'short' })
      await expect.element(page.getByText(`Snoozed until ${wake}`, { exact: false })).toBeVisible()
      await userEvent.keyboard('j')
      await userEvent.keyboard('j')
      await userEvent.keyboard('j')
      await expect.element(pane().getByRole('heading', { level: 3, name: 'billing' })).toBeVisible()
      await expect.element(pane().getByText(`until ${wake}`)).toBeVisible()
    })

    it('opens the group and selects the item for a link to a snoozed item', async () => {
      withSnoozedItem()
      await at('?item=flaky%3Abilling')
      await expect.element(pane().getByRole('heading', { level: 3, name: 'billing' })).toBeVisible()
      await expect.element(snoozedGroup()).toHaveAttribute('aria-expanded', 'true')
    })

    it('selects nothing, with a notice, for a link to an item that is gone', async () => {
      withSnoozedItem()
      await at('?item=flaky%3Anowhere')
      await expect.element(page.getByText('That item is no longer in Triage.')).toBeVisible()
      await expect.element(pane()).not.toBeInTheDocument()
      // Choosing a row clears it.
      await page.getByRole('button', { name: /^Flaky, home/ }).click()
      await expect.element(pane().getByRole('heading', { level: 3, name: 'home' })).toBeVisible()
      await expect
        .element(page.getByText('That item is no longer in Triage.'))
        .not.toBeInTheDocument()
    })

    const asleep = () =>
      item('billing', { snoozed: true, snoozeKind: 'next_week', snoozedUntil: SNOOZED_UNTIL })
    /** A server whose snoozed `billing` item wakes when asked, with an Undo token that puts it back. */
    function unsnoozeServer(fail = false) {
      let current = [...items(), asleep()]
      return fakeApi({
        [`GET ${BASE}/triage`]: () => ({ body: queue(current) }),
        [`GET ${BASE}/snapshots/home/history`]: { body: history },
        [`GET ${BASE}/snapshots/billing/history`]: { body: history },
        [`POST ${BASE}/triage/unsnooze`]: () => {
          if (fail) return { status: 500, body: { error: 'boom' } }
          current = [...items(), item('billing')]
          return { body: { undo: { id: 'u9', expiresAt: '2099-01-01T00:00:00.000Z' } } }
        },
        [`POST ${BASE}/undo/u9`]: () => {
          current = [...items(), asleep()]
          return { body: { undone: true } }
        },
      })
    }
    const unsnoozeCall = (api: ReturnType<typeof unsnoozeServer>) =>
      api.of('POST').find((c) => c.path === `${BASE}/triage/unsnooze`)?.body

    it('unsnoozes from the pane at once, with an Undo toast that snoozes it again', async () => {
      const api = unsnoozeServer()
      await show()
      await selectBilling()
      await expect.element(pane().getByRole('button', { name: 'Snooze' })).not.toBeInTheDocument()
      await pane().getByRole('button', { name: 'Unsnooze' }).click()
      await expect.element(toastNamed('Unsnoozed')).toBeVisible()
      expect(unsnoozeCall(api)).toEqual({ kind: 'flaky', key: 'billing' })
      await expect.element(page.getByRole('list', { name: 'Flaky, 2 items' })).toBeVisible()
      await expect.element(snoozedGroup()).not.toBeInTheDocument()
      // Still selected, now asleep no more: the pane offers Snooze again.
      await expect.element(pane().getByRole('button', { name: 'Snooze' })).toBeVisible()
      await toastNamed('Unsnoozed').getByRole('button', { name: 'Undo' }).click()
      await expect.element(toastNamed('Undone')).toBeVisible()
      await expect.element(snoozedGroup()).toHaveTextContent('Snoozed1')
    })

    it('unsnoozes with H on a snoozed item', async () => {
      const api = unsnoozeServer()
      await show()
      await selectBilling()
      await userEvent.keyboard('h')
      await expect.element(toastNamed('Unsnoozed')).toBeVisible()
      expect(unsnoozeCall(api)).toEqual({ kind: 'flaky', key: 'billing' })
    })

    it('offers Unsnooze, not the snooze choices, in a snoozed row menu', async () => {
      const api = unsnoozeServer()
      await show()
      await snoozedGroup().click()
      await page.getByRole('button', { name: /^Flaky, billing/ }).click({ button: 'right' })
      await expect.element(page.getByRole('menuitem', { name: 'Unsnooze' })).toBeVisible()
      await expect
        .element(page.getByRole('menuitem', { name: /^Snooze until/ }))
        .not.toBeInTheDocument()
      await page.getByRole('menuitem', { name: 'Unsnooze' }).click()
      await expect.element(toastNamed('Unsnoozed')).toBeVisible()
      expect(unsnoozeCall(api)).toEqual({ kind: 'flaky', key: 'billing' })
    })

    it('puts the item back in the Snoozed group when the server says no', async () => {
      unsnoozeServer(true)
      await show()
      await selectBilling()
      await pane().getByRole('button', { name: 'Unsnooze' }).click()
      await expect.element(toastNamed('Unsnoozed')).not.toBeInTheDocument()
      await expect.element(snoozedGroup()).toHaveTextContent('Snoozed1')
      await expect.element(page.getByRole('list', { name: 'Flaky, 1 item' })).toBeVisible()
    })

    it('moves an item to the Snoozed group when it is snoozed', async () => {
      let current: Record<string, unknown>[] = items()
      fakeApi({
        [`GET ${BASE}/triage`]: () => ({ body: queue(current) }),
        [`GET ${BASE}/snapshots/home/history`]: { body: history },
        [`POST ${BASE}/triage/snooze`]: () => {
          current = current.map((i) =>
            i['key'] === 'home'
              ? Object.assign({}, i, {
                  snoozed: true,
                  snoozeKind: 'tomorrow',
                  snoozedUntil: SNOOZED_UNTIL,
                })
              : i,
          )
          return { body: {} }
        },
      })
      await show()
      await userEvent.keyboard('h')
      await page.getByRole('menuitem', { name: 'Tomorrow' }).click()
      await expect.element(snoozedGroup()).toHaveTextContent('Snoozed1')
      await expect
        .element(page.getByRole('list', { name: 'Flaky, 1 item' }))
        .not.toBeInTheDocument()
    })
  })

  it('shows an error with a retry', async () => {
    fakeApi({ [`GET ${BASE}/triage`]: { status: 500, body: { error: 'boom' } } })
    await show()
    await expect.element(page.getByText('boom')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Try again' })).toBeVisible()
  })

  it('holds a skeleton while loading', async () => {
    fakeFetch({ [`GET ${BASE}/triage`]: pending })
    await show()
    await expect
      .element(page.getByRole('heading', { name: 'Nothing to triage' }))
      .not.toBeInTheDocument()
  })

  it('assigns to me with M, at once', async () => {
    const api = server()
    await show()
    await expect.element(page.getByRole('button', { name: 'Assign to me' })).toBeVisible()
    await userEvent.keyboard('m')
    await vi.waitFor(() =>
      expect(api.of('POST').find((c) => c.path === `${BASE}/triage/assign`)?.body).toEqual({
        kind: 'flaky',
        key: 'home',
        assigneeId: 'u1',
      }),
    )
  })

  it('says Assigned to you in a toast, and Undo takes it back', async () => {
    const api = server()
    await show()
    await expect.element(page.getByRole('button', { name: 'Assign to me' })).toBeVisible()
    await userEvent.keyboard('m')
    await expect.element(toastNamed('Assigned to you')).toBeVisible()
    await toastNamed('Assigned to you').getByRole('button', { name: 'Undo' }).click()
    await expect.element(toastNamed('Undone')).toBeVisible()
    expect(api.of('POST').map((c) => c.path)).toEqual([`${BASE}/triage/assign`, `${BASE}/undo/t1`])
  })

  it('names the failure in a toast when assigning fails', async () => {
    const api = server()
    api.set(`POST ${BASE}/triage/assign`, {
      status: 403,
      body: { error: 'Only members can triage' },
    })
    await show()
    await expect.element(page.getByRole('button', { name: 'Assign to me' })).toBeVisible()
    await userEvent.keyboard('m')
    await expect
      .element(toastNamed("Couldn't update the item: Only members can triage"))
      .toBeVisible()
  })

  it('dismisses at once with a Dismissed toast, and Undo brings the item back', async () => {
    const api = server()
    await show()
    await expect.element(page.getByRole('button', { name: 'Dismiss' })).toBeVisible()
    await userEvent.keyboard('d')
    await expect.element(toastNamed('Dismissed')).toBeVisible()
    await expect.element(page.getByRole('list', { name: /^Flaky/ })).not.toBeInTheDocument()
    await toastNamed('Dismissed').getByRole('button', { name: 'Undo' }).click()
    await expect.element(toastNamed('Undone')).toBeVisible()
    await expect.element(page.getByRole('list', { name: /^Flaky/ })).toBeVisible()
    expect(api.of('POST').map((c) => c.path)).toContain(`${BASE}/undo/t1`)
  })

  it('dismisses with D and moves to the next item', async () => {
    const api = server()
    await show()
    await expect.element(page.getByRole('button', { name: 'Dismiss' })).toBeVisible()
    await userEvent.keyboard('d')
    await vi.waitFor(() =>
      expect(api.of('POST').find((c) => c.path === `${BASE}/triage/dismiss`)?.body).toEqual({
        kind: 'flaky',
        key: 'home',
      }),
    )
    await expect.element(page.getByRole('list', { name: /^Flaky/ })).not.toBeInTheDocument()
    await expect.element(pane()).toBeVisible()
  })

  it('snoozes with H through the shared menu', async () => {
    const api = server()
    await show()
    await expect.element(page.getByRole('button', { name: 'Snooze' })).toBeVisible()
    await userEvent.keyboard('h')
    await page.getByRole('menuitem', { name: 'Tomorrow' }).click()
    await vi.waitFor(() =>
      expect(api.of('POST').find((c) => c.path === `${BASE}/triage/snooze`)?.body).toEqual({
        kind: 'flaky',
        key: 'home',
        choice: 'tomorrow',
      }),
    )
  })

  it('moves the selection with J and K', async () => {
    server()
    await show()
    await expect.element(pane().getByRole('heading', { level: 3, name: 'home' })).toBeVisible()
    await userEvent.keyboard('j')
    await expect.element(pane().getByRole('heading', { level: 3, name: 'pricing' })).toBeVisible()
    await userEvent.keyboard('k')
    await expect.element(pane().getByRole('heading', { level: 3, name: 'home' })).toBeVisible()
  })

  it('shows the screenshot as a preview linking to its build, with an Open in build pill', async () => {
    server()
    await show()
    const preview = page.getByRole('link', { name: 'Open in build #12: home' }).first()
    await expect.element(preview).toBeVisible()
    await expect.element(preview).toHaveAttribute('href', '/acme/web/builds/12?shot=home')
    expect(preview.element().textContent).toContain('Open in build')
    // The filmstrip's frames link to their own builds.
    await expect
      .element(page.getByRole('link', { name: 'Open home in build #11, same' }))
      .toHaveAttribute('href', '/acme/web/builds/11?shot=home')
  })

  it('opens the item in its build on a double click and on Enter, with the screenshot selected', async () => {
    server()
    const { router } = await show()
    await expect.element(pane()).toBeVisible()
    await page.getByRole('button', { name: /pricing/ }).dblClick()
    await expect.poll(() => router.state.location.pathname).toBe('/acme/web/builds/12')
    expect(router.state.location.search).toMatchObject({ shot: 'pricing' })
  })

  it('opens the selected item with Enter from the list', async () => {
    server()
    const { router } = await show()
    await expect.element(pane()).toBeVisible()
    await userEvent.keyboard('j')
    await userEvent.keyboard('{Enter}')
    await expect.poll(() => router.state.location.pathname).toBe('/acme/web/builds/12')
    expect(router.state.location.search).toMatchObject({ shot: 'pricing' })
  })

  it('shows the pane facts and the actions at the bottom of the pane', async () => {
    server()
    await show()
    const facts = pane()
    await expect.element(facts.getByText('Assignee')).toBeVisible()
    await expect.element(facts.getByText('In triage for')).toBeVisible()
    await expect.element(facts.getByText('2 days')).toBeVisible()
    await expect.element(facts.getByText('2 pull requests show it as changed')).toBeVisible()
    await expect.element(facts.getByText('Unassigned')).toBeVisible()
    for (const name of ['Assign to me', 'Snooze', 'Dismiss']) {
      // oxlint-disable-next-line no-await-in-loop -- tiny fixed list
      await expect.element(facts.getByRole('button', { name })).toBeVisible()
    }
    await expect
      .element(facts.getByRole('button', { name: 'Re-run comparison' }))
      .not.toBeInTheDocument()
  })

  it('names who is on triage beside Unassigned', async () => {
    fakeApi({
      [`GET ${BASE}/triage`]: { body: queue([item('home')], { id: 'u2', name: 'Grace Hopper' }) },
    })
    await show()
    await expect.element(pane().getByText('Unassigned · Grace Hopper is on triage')).toBeVisible()
  })

  it('says an assignee was picked automatically, not by a person', async () => {
    fakeApi({
      [`GET ${BASE}/triage`]: {
        body: queue([
          item('home', { assignee: { id: 'u2', name: 'Grace Hopper', image: null, auto: true } }),
        ]),
      },
    })
    await show()
    await expect.element(pane().getByText('· on triage')).toBeVisible()
  })

  it('shows no such note for an assignee a person chose', async () => {
    fakeApi({
      [`GET ${BASE}/triage`]: {
        body: queue([
          item('home', { assignee: { id: 'u2', name: 'Grace Hopper', image: null, auto: false } }),
        ]),
      },
    })
    await show()
    await expect.element(pane().getByText('Grace Hopper')).toBeVisible()
    expect(pane().getByText('· on triage').elements()).toHaveLength(0)
  })

  it('shows a new screenshot with no baseline next to where it was first seen', async () => {
    server()
    await show()
    await userEvent.keyboard('j')
    await expect.element(pane().getByText('None yet')).toBeVisible()
    await expect.element(pane().getByText('First seen in #12')).toBeVisible()
    await expect
      .element(pane().getByRole('button', { name: 'Re-run comparison' }))
      .not.toBeInTheDocument()
  })

  it('shows why a failed build failed and re-runs its comparison, counting it as handled', async () => {
    const api = server()
    await show()
    await userEvent.keyboard('j')
    await userEvent.keyboard('j')
    await expect.element(pane().getByText('2 files over the 25 MB limit')).toBeVisible()
    await expect.element(pane().getByText('The check on this commit is failing')).toBeVisible()
    await pane().getByRole('button', { name: 'Re-run comparison' }).click()
    await vi.waitFor(() =>
      expect(api.of('POST').find((c) => c.path === `${BASE}/triage/rerun`)?.body).toEqual({
        number: 9,
      }),
    )
    await expect.element(page.getByRole('list', { name: /^Failed/ })).not.toBeInTheDocument()
    await expect.element(page.getByRole('status').getByText('2 · 1 handled')).toBeVisible()
  })

  it("puts a failed build back with the server's reason when it can't be compared again", async () => {
    const reason = "Build #9 can't be compared again: its upload never finished"
    const api = server()
    api.set(`POST ${BASE}/triage/rerun`, { status: 409, body: { error: reason } })
    await show()
    await userEvent.keyboard('j')
    await userEvent.keyboard('j')
    await pane().getByRole('button', { name: 'Re-run comparison' }).click()
    await expect.element(page.getByRole('alert').getByText(reason)).toBeVisible()
    await expect.element(page.getByRole('list', { name: /^Failed/ })).toBeVisible()
  })

  describe('why it is flaky', () => {
    const both = {
      kind: 'both',
      flipFlop: {
        count: 2,
        threshold: 2,
        window: 10,
        returns: [
          { build: 7, backTo: 5 },
          { build: 11, backTo: 9 },
        ],
      },
      reruns: { build: 9, runs: 3, differing: 2, commits: 1 },
    }

    it('says it in a section of the pane, with the evidence as links to the builds involved', async () => {
      flakyServer(both)
      await show()
      const why = pane().getByText("Why it's flaky")
      await expect.element(why).toBeVisible()
      await expect
        .element(
          pane().getByText(
            "Differed across 3 runs of one commit and came back to an earlier image 2 times in the last 10 commits; the project's limit is 2, and one disagreement is enough.",
          ),
        )
        .toBeVisible()
      const evidence = pane().getByRole('list', { name: 'Evidence' })
      const lines = evidence.getByRole('listitem')
      await expect.element(lines.nth(0)).toHaveTextContent("#7 went back to #5's image")
      await expect.element(lines.nth(1)).toHaveTextContent("#11 went back to #9's image")
      await expect.element(lines.nth(2)).toHaveTextContent('#9: 2 of 3 runs differ')
      await expect
        .element(evidence.getByRole('link', { name: 'Open home in build #7' }))
        .toHaveAttribute('href', '/acme/web/builds/7?shot=home')
      await expect
        .element(evidence.getByRole('link', { name: 'Open home in build #9' }))
        .toHaveAttribute('href', '/acme/web/builds/9?shot=home')
    })

    it('marks the strip cells of the builds that went back, and the row says it short', async () => {
      flakyServer(both)
      await show()
      const film = page.getByRole('list', { name: 'Changed in 5 of the last 10 commits' })
      await expect
        .element(film.getByRole('link', { name: /^Open home in build #7,.*part of why/ }))
        .toBeVisible()
      await expect
        .element(film.getByRole('link', { name: 'Open home in build #8, changed' }))
        .toBeVisible()
      await expect
        .element(
          page
            .getByRole('list', { name: 'Flaky, 1 item' })
            .getByText(
              'Differed across 3 runs of one commit and came back to an earlier image 2 times',
            ),
        )
        .toBeVisible()
    })

    it('says a flip-flop alone, with the limit', async () => {
      flakyServer({
        kind: 'flip_flop',
        flipFlop: { ...both.flipFlop, count: 1, returns: [{ build: 7, backTo: 5 }] },
      })
      await show()
      await expect
        .element(
          pane().getByText(
            "Came back to an earlier image once in the last 10 commits; the project's limit is 2.",
          ),
        )
        .toBeVisible()
    })
  })

  it('counts snoozed and dismissed items as handled', async () => {
    server()
    await show()
    await userEvent.keyboard('d')
    await expect.element(page.getByRole('status').getByText('2 · 1 handled')).toBeVisible()
  })
})

describe('resizing the details pane', () => {
  it('has a handle that resizes the pane and keeps the width', async () => {
    server()
    await renderPage(<TriagePage />, {
      route: '/$workspace/$project/triage',
      url: '/acme/web/triage?item=no_baseline%3Apricing',
      otherRoutes: ['/$workspace/$project/builds/$number', '/$workspace/$project/settings/reviews'],
      announcer: true,
      viewport: [1400, 900],
    })
    await expect.element(pane().getByRole('heading', { name: 'pricing' })).toBeVisible()
    await expectResize(
      page.getByRole('separator', { name: 'Resize the details pane' }),
      'triage-pane',
      () => pane().element().getBoundingClientRect().width,
      { dx: -60, grows: -1 },
    )
  })
})

describe('the details pane in a narrow window', () => {
  it('leaves the list its space, whatever width is stored', async () => {
    server()
    await renderPage(<TriagePage />, {
      route: '/$workspace/$project/triage',
      url: '/acme/web/triage?item=no_baseline%3Apricing',
      otherRoutes: ['/$workspace/$project/builds/$number', '/$workspace/$project/settings/reviews'],
      announcer: true,
      viewport: [1000, 800],
    })
    usePaneStore.setState({ widths: { 'triage-pane': PANES['triage-pane'].max } })
    await expect.element(pane().getByRole('heading', { name: 'pricing' })).toBeVisible()
    const handle = page.getByRole('separator', { name: 'Resize the details pane' })
    const split = () => parentOf(handle.element())
    await expectLimitedToSpace(handle, 'triage-pane', {
      pane: () => pane().element(),
      main: () => split().firstElementChild?.getBoundingClientRect().width ?? 0,
      container: split,
      grows: -1,
      to: 830,
    })
  })
})

describe('TriagePage on a phone', () => {
  it('keeps the header on one line with the on-triage chip, and the rows have no arrow button', async () => {
    await page.viewport(390, 844)
    fakeApi({
      [`GET ${BASE}/triage`]: { body: queue(items(), { id: 'u2', name: 'Grace Hopper' }) },
      [`GET ${BASE}/snapshots/home/history`]: { body: history },
    })
    await show()
    await expect.element(page.getByRole('list', { name: 'Flaky, 1 item' })).toBeVisible()
    expect(pageHeader().getBoundingClientRect().height).toBeLessThanOrEqual(52)
    // The chip is the avatar there; its name is still the accessible one.
    await expect.element(page.getByLabelText(/Grace Hopper/).first()).toBeInTheDocument()
    // The row has no "Open in build" chip (the pane's preview says it once).
    expect(page.getByRole('list').getByText('Open in build ↗').elements()).toHaveLength(0)
    expectNoSidewaysScroll()
  })

  it('opens the selected item as a sheet over the list', async () => {
    await page.viewport(390, 844)
    server()
    await show()
    await expect.element(page.getByRole('list', { name: 'Flaky, 1 item' })).toBeVisible()
    // Nothing is beside the list, and nothing has opened yet.
    expect(page.getByRole('region', { name: 'Details' }).elements()).toHaveLength(0)
    expect(openDialogs()).toHaveLength(0)
    expectNoSidewaysScroll()
    await page.getByRole('list', { name: 'No baseline, 1 item' }).getByRole('button').click()
    const sheet = page.getByRole('dialog', { name: 'Details' })
    await expect.element(sheet).toBeVisible()
    await expect.element(sheet.getByRole('region', { name: 'Details' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => openDialogs().length).toBe(0)
  })

  it('never scrolls sideways, with long names in the rows and the sheet open', async () => {
    await page.viewport(390, 844)
    const long = `${'checkout-flow/payment-method-selection-with-saved-cards-'.repeat(3)}mobile`
    fakeApi({
      [`GET ${BASE}/triage`]: {
        body: queue([
          item(long, { history: tenBuilds, blocking: 2 }),
          item('no-baseline-with-a-very-long-name-that-never-fits-on-a-phone-screen-at-all', {
            kind: 'no_baseline',
          }),
        ]),
      },
      [`GET ${BASE}/snapshots/${long}/history`]: { body: history },
    })
    await show()
    await expect.element(page.getByRole('list', { name: 'Flaky, 1 item' })).toBeVisible()
    expectNoSidewaysScroll()
    for (const row of page.getByRole('listitem').elements()) {
      expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(window.innerWidth)
    }
    await page.getByRole('list', { name: 'Flaky, 1 item' }).getByRole('button').first().click()
    await expect.element(page.getByRole('dialog', { name: 'Details' })).toBeVisible()
    expectNoSidewaysScroll()
  })

  it('keeps the pane beside the list on a desktop', async () => {
    await page.viewport(1280, 800)
    server()
    await show()
    await expect.element(pane()).toBeVisible()
    expect(openDialogs()).toHaveLength(0)
  })
})

const flakyRow = () => page.getByRole('list', { name: 'Flaky, 1 item' }).getByRole('listitem')

describe('right-click menu on a triage row', () => {
  it('offers the row quick actions, with Re-run only on a failed one', async () => {
    server()
    await show()
    await expect.element(flakyRow()).toBeVisible()
    await flakyRow().click({ button: 'right' })
    await expect
      .poll(() =>
        page
          .getByRole('menuitem')
          .elements()
          .map((el) => el.textContent),
      )
      .toEqual([
        'Open in build',
        'Open in new tab',
        'Copy link',
        'Assign to me',
        'Snooze until next push',
        'Snooze until tomorrow',
        'Snooze until next week',
        'Dismiss',
      ])
  })

  it('assigns the row to me at once with an Undo toast', async () => {
    const api = server()
    await show()
    await flakyRow().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Assign to me' }).click()
    await expect.element(toastNamed('Assigned to you')).toBeVisible()
    expect(api.of('POST').find((c) => c.path === `${BASE}/triage/assign`)?.body).toEqual({
      kind: 'flaky',
      key: 'home',
      assigneeId: 'u1',
    })
    await toastNamed('Assigned to you').getByRole('button', { name: 'Undo' }).click()
    await expect.element(toastNamed('Undone')).toBeVisible()
  })

  it('dismisses the row, and Undo brings it back', async () => {
    server()
    await show()
    await flakyRow().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Dismiss' }).click()
    await expect.element(toastNamed('Dismissed')).toBeVisible()
    await toastNamed('Dismissed').getByRole('button', { name: 'Undo' }).click()
    await expect.element(toastNamed('Undone')).toBeVisible()
  })

  it('snoozes the row until tomorrow', async () => {
    const api = server()
    await show()
    await flakyRow().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Snooze until tomorrow' }).click()
    await expect.element(toastNamed('Snoozed')).toBeVisible()
    expect(api.of('POST').find((c) => c.path === `${BASE}/triage/snooze`)?.body).toMatchObject({
      key: 'home',
    })
  })
})

const row = (name: string) => page.getByRole('button', { name: new RegExp(`^Flaky, ${name},`) })

const toThird = async () => {
  await expect.element(row('one')).toBeVisible()
  await userEvent.keyboard('j')
  await userEvent.keyboard('j')
  await expect.element(row('three')).toHaveFocus()
}

describe('changes the server is slow to answer', () => {
  const names = ['one', 'two', 'three', 'four', 'five']
  /** Five items; every dismissal waits until `answer` (by the item's key) or `refuse`. */
  function slowServer() {
    let left = names
    const waiting = new Map<unknown, (reply: { body: unknown; status?: number }) => void>()
    const api = fakeApi({
      [`GET ${BASE}/triage`]: () => ({ body: queue(left.map((n) => item(n))) }),
      ...Object.fromEntries(
        names.map((n) => [`GET ${BASE}/snapshots/${n}/history`, { body: history }]),
      ),
      [`POST ${BASE}/triage/dismiss`]: (body) =>
        new Promise((resolve) => waiting.set(field(body, 'key'), resolve)),
    })
    return {
      sent: () => api.of('POST').map((c) => field(c.body, 'key')),
      answer: (key: string) => {
        left = left.filter((n) => n !== key)
        waiting.get(key)?.({
          body: { undo: { id: `undo-${key}`, expiresAt: '2099-01-01T00:00:00.000Z' } },
        })
      },
      refuse: (key: string) =>
        waiting.get(key)?.({ body: { error: 'Someone else has it' }, status: 409 }),
    }
  }

  it('dismisses the next item with the second key press, and offers Undo for both', async () => {
    const slow = slowServer()
    await show()
    await toThird()
    await userEvent.keyboard('d')
    await expect.element(row('four')).toHaveFocus()
    await userEvent.keyboard('d')
    await expect.poll(slow.sent).toEqual(['three', 'four'])
    await expect.element(row('five')).toHaveFocus()
    slow.answer('three')
    slow.answer('four')
    await expect.poll(() => toastNamed('Dismissed').elements().length).toBe(2)
    expect(toasts().getByRole('button', { name: 'Undo' }).elements()).toHaveLength(2)
    await expect.element(row('five')).toHaveFocus()
  })

  it('dismisses one item for one press, however long the key is held', async () => {
    const slow = slowServer()
    const { queryClient } = await show()
    await toThird()
    await userEvent.keyboard('{d>4/}')
    await expect.poll(slow.sent).toEqual(['three'])
    slow.answer('three')
    await settled(queryClient)
    expect(slow.sent()).toEqual(['three'])
  })

  it('puts back only the item the server refused', async () => {
    const slow = slowServer()
    await show()
    await toThird()
    await userEvent.keyboard('d')
    await userEvent.keyboard('d')
    await expect.poll(slow.sent).toHaveLength(2)
    slow.refuse('three')
    await expect.element(row('three')).toBeVisible()
    await expect.element(row('four')).not.toBeInTheDocument()
    await expect.element(toastNamed(/Someone else has it/)).toBeVisible()
    slow.answer('four')
    await expect.element(toastNamed('Dismissed')).toBeVisible()
  })

  it('says so, with Undo, after the person has left the page', async () => {
    const slow = slowServer()
    const { router } = await show()
    await toThird()
    await userEvent.keyboard('d')
    await expect.poll(slow.sent).toHaveLength(1)
    await router.navigate({
      to: '/$workspace/$project/builds/$number',
      params: { workspace: 'acme', project: 'web', number: '12' },
    })
    await expect.element(row('one')).not.toBeInTheDocument()
    slow.answer('three')
    await expect
      .element(toastNamed('Dismissed').getByRole('button', { name: 'Undo' }))
      .toBeVisible()
  })
})

/** A queue that others change: `now` is what the server holds, sent by a live refetch. */
const shared = async (names: string[], search = '') => {
  let left = names
  const api = fakeApi({
    [`GET ${BASE}/triage`]: () => ({ body: queue(left.map((n) => item(n))) }),
    ...Object.fromEntries(
      ['zero', ...names].map((n) => [`GET ${BASE}/snapshots/${n}/history`, { body: history }]),
    ),
    [`POST ${BASE}/triage/dismiss`]: { body: { undo: null } },
    [`POST ${BASE}/triage/snooze`]: { body: { undo: null } },
  })
  const { queryClient } = await at(search)
  return {
    sent: () => api.of('POST').map((c) => field(c.body, 'key')),
    now: async (next: string[]) => {
      left = next
      await queryClient.invalidateQueries({ queryKey: ['triage'] })
      await settled(queryClient)
    },
  }
}

const HANDLED = 'That item was handled by someone else. Choose an item to go on.'
const focusDismiss = () => {
  const button = pane().getByRole('button', { name: 'Dismiss' }).element()
  if (button instanceof HTMLElement) button.focus()
}

describe('changes made by somebody else', () => {
  it('shows the neighbor of a selected item that goes, and waits for a move before D works', async () => {
    const others = await shared(['one', 'two', 'three', 'four'])
    await toThird()
    await others.now(['one', 'two', 'four'])
    await expect.element(row('four')).toHaveFocus()
    await expect.element(pane().getByRole('heading', { level: 3, name: 'four' })).toBeVisible()
    await userEvent.keyboard('d')
    await userEvent.keyboard('d')
    await expect.element(toastNamed(HANDLED)).toBeVisible()
    expect(toastNamed(HANDLED).elements()).toHaveLength(1)
    expect(others.sent()).toEqual([])
    await userEvent.keyboard('k')
    // Chosen again: the message no longer holds, long before it would time out.
    await expect.element(toastNamed(HANDLED), { timeout: 1000 }).not.toBeInTheDocument()
    await userEvent.keyboard('d')
    await expect.poll(others.sent).toEqual(['two'])
  })

  it('moves the focus each time, also from a button, whose key never reaches the neighbor', async () => {
    const others = await shared(['one', 'two', 'three', 'four'])
    await toThird()
    focusDismiss()
    await others.now(['one', 'two', 'four'])
    await expect.element(row('four')).toHaveFocus()
    focusDismiss()
    await others.now(['one', 'two'])
    await expect.element(row('two')).toHaveFocus()
    await userEvent.keyboard(' ')
    await settled()
    expect(others.sent()).toEqual([])
  })

  it('says the other reason when a linked item came and went again', async () => {
    const others = await shared(['one', 'two'], '?item=flaky%3Azero')
    await expect.element(row('one')).toBeVisible()
    await userEvent.keyboard('d')
    await expect.element(toastNamed(/isn't in this list/)).toBeVisible()
    await others.now(['one', 'two', 'zero'])
    await expect
      .element(toastNamed(/isn't in this list/), { timeout: 1000 })
      .not.toBeInTheDocument()
    await others.now(['one', 'two'])
    await userEvent.keyboard('d')
    await expect.element(toastNamed(HANDLED)).toBeVisible()
  })

  it('selects a linked item when the list gets it, and nothing before', async () => {
    const others = await shared(['one', 'two'], '?item=flaky%3Azero')
    await expect.element(row('one')).toBeVisible()
    await expect.element(pane()).not.toBeInTheDocument()
    await userEvent.keyboard('d')
    await others.now(['one', 'two', 'zero'])
    await expect.element(pane().getByRole('heading', { level: 3, name: 'zero' })).toBeVisible()
    await userEvent.keyboard('d')
    await expect.poll(others.sent).toEqual(['zero'])
  })

  it('keeps the first item selected when a new one arrives above it', async () => {
    const others = await shared(['one', 'two'])
    await expect.element(pane().getByRole('heading', { level: 3, name: 'one' })).toBeVisible()
    await others.now(['zero', 'one', 'two'])
    await expect.element(row('zero')).toBeVisible()
    await userEvent.keyboard('d')
    await expect.poll(others.sent).toEqual(['one'])
  })

  it('closes the snooze menu when its item goes, instead of snoozing another', async () => {
    const others = await shared(['one', 'two', 'three', 'four'])
    await toThird()
    await userEvent.keyboard('h')
    await expect.element(page.getByRole('menuitem', { name: 'Tomorrow' })).toBeVisible()
    await others.now(['one', 'two', 'four'])
    await expect.element(page.getByRole('menuitem', { name: 'Tomorrow' })).not.toBeInTheDocument()
    expect(others.sent()).toEqual([])
  })
})

it("doesn't offer a comparison again when the server says it can't run", async () => {
  fakeApi({
    [`GET ${BASE}/triage`]: {
      body: queue([item('build:9', { kind: 'failed', snapshotName: null, canRerun: false })]),
    },
  })
  await show()
  await expect.element(pane().getByRole('button', { name: 'Dismiss' })).toBeVisible()
  expect(page.getByRole('button', { name: 'Re-run comparison' }).elements()).toHaveLength(0)
})
