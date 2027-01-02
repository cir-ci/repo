import type { Build, Review } from '@circi/api'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { useReviewQueueStore } from '#lib/stores/review-queue-store.ts'
import { deferred, type FakeRequest, json } from '#test/support/fetch.ts'
import {
  drawerOf,
  focusedId,
  heading,
  leaveHistory,
  markedRows,
  openNextApp,
  pane,
  paneButton,
  paneLink,
  PHONE,
  sheetOf,
} from '#test/support/next-app.tsx'
import { expectNoSidewaysScroll } from '#test/support/overflow.ts'
import { expectOnePrimaryPerArea } from '#test/support/primary-buttons.ts'

import { pictured } from '../../../visual/data.ts'
import { nextRoutes, reviewsAnswer } from '../../../visual/next-data.ts'
import { buildAnswer } from '../../../visual/queue-data.ts'
import { scenes } from '../../../visual/queue-scenes.ts'

const REVIEWS = '/workspaces/acme/reviews'
const UNDO = { id: 'u1', expiresAt: '2099-01-01T00:00:00.000Z' }

let routes: Record<string, unknown>
beforeEach(() => {
  routes = nextRoutes()
  useReviewQueueStore.getState().reset()
})
const open = (url = `${REVIEWS}?review=r7`, size?: [number, number]) =>
  openNextApp(url, routes, size)
const key = (keys: string) => userEvent.keyboard(keys)
const shownId = () =>
  document.querySelector<HTMLElement>('#content [data-row-id]')?.dataset['rowId']

describe('the brief', () => {
  it('has when it is due, who reviews, the changed screenshots and the comments', async () => {
    await open()
    await expect.element(heading(/#7 Redesign the checkout/)).toBeVisible()
    for (const name of ['Due', 'Reviewers', 'Merge', /^Changed screenshots/, 'Latest comments'])
      // oxlint-disable-next-line no-await-in-loop -- one assertion after another
      await expect.element(pane().getByRole('heading', { level: 3, name })).toBeVisible()
    await expect.element(pane().getByText('Is the wider button on purpose?')).toBeVisible()
    await expect.element(pane().getByText('checkout / payment').first()).toBeVisible()
    expectOnePrimaryPerArea()
  })

  it('calls a build without a title by its number', async () => {
    await open(`${REVIEWS}?review=r3`)
    await expect.element(heading('Build #3')).toBeVisible()
  })

  it('says so when a link names a review that is gone', async () => {
    await open(`${REVIEWS}?review=nope`)
    await expect.element(pane().getByText("That review isn't here")).toBeVisible()
    await paneButton('Go to the first review').click()
    await expect.poll(shownId).toBe('r5')
  })

  it('asks only about the build it stops at, not the ones J runs past', async () => {
    const { calls } = await openWithCalls()
    await expect.poll(shownId).toBe('r5')
    await key('jj')
    await expect.poll(() => markedRows()[0]).toContain('#3')
    await expect.poll(() => calls('/api/projects/acme/web/builds/3')).toBeGreaterThan(0)
    expect(calls('/api/projects/acme/web/builds/7')).toBe(0)
  })
})

async function openWithCalls() {
  const app = await open(REVIEWS)
  return { ...app, calls: (path: string) => app.sent(path, 'GET').length }
}

it('finding goes to the first match when it hides the chosen one', async () => {
  const { search } = await open()
  await expect.poll(shownId).toBe('r7')
  await key('/')
  await expect.poll(() => document.activeElement?.tagName).toBe('INPUT')
  await key('header')
  await expect.poll(search).toMatchObject({ q: 'header' })
  await expect.poll(shownId).toBe('r5')
})

describe('the way into the review', () => {
  it('opens the build and keeps the queue, so the review can show its place', async () => {
    const { href } = await open()
    await expect.element(pane().getByText('2 of 3')).toBeVisible()
    await paneLink('(Start|Continue) review').click()
    await expect.poll(href).toContain('/acme/web/builds/7')
    const { queue } = useReviewQueueStore.getState()
    expect(queue?.builds.map((b) => b.number)).toEqual([5, 7, 3])
    expect(queue?.from).toContain(REVIEWS)
  })
})

describe('its actions', () => {
  it('snoozes the one on screen, shows the next at once, and can be undone', async () => {
    const path = '/api/projects/acme/web/review-requests/r7'
    routes[`POST ${path}/snooze`] = { id: 'r7', undo: UNDO }
    routes['POST /api/projects/acme/web/undo/u1'] = { undone: true }
    const { sent } = await open()
    await expect.poll(shownId).toBe('r7')
    await key('h')
    await page.getByRole('menuitem', { name: /^Tomorrow/ }).click()
    await expect.poll(shownId).toBe('r3')
    await expect.poll(() => sent(`${path}/snooze`)).toHaveLength(1)
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => sent('/api/projects/acme/web/undo/u1')).toHaveLength(1)
  })

  it("says so and keeps the review when it couldn't be approved", async () => {
    routes['POST /api/projects/acme/web/builds/7/snapshots/review'] = () =>
      json({ error: 'The server is busy' }, 500)
    await open()
    await expect.poll(shownId).toBe('r7')
    await paneButton('Approve').click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Approve all' }).click()
    await expect.element(page.getByRole('dialog', { name: /Couldn't/ })).toBeVisible()
    await expect
      .element(drawerOf('Reviews').getByRole('link', { name: /Redesign the checkout/ }))
      .toBeVisible()
  })

  it("a row's menu acts on that row", async () => {
    const path = '/api/projects/acme/web/review-requests/r5/snooze'
    routes[`POST ${path}`] = { id: 'r5', undo: UNDO }
    const { sent } = await open()
    await expect.poll(shownId).toBe('r7')
    await drawerOf('Reviews')
      .getByRole('link', { name: /New header with search/ })
      .click({ button: 'right' })
    await page.getByRole('menuitem', { name: /tomorrow/i }).click()
    await expect.poll(() => sent(path)).toHaveLength(1)
    expect(shownId()).toBe('r7')
  })

  it('nudges the reviewer of a build they asked about, once', async () => {
    routes = scenes['reviews created']!.routes()
    const path = '/api/projects/acme/web/review-requests/r7/nudge'
    routes[`POST ${path}`] = { id: 'r7', nudged: true }
    const { sent } = await open(`${REVIEWS}?tab=created`)
    await paneButton('Nudge Alan').click()
    await expect.poll(() => sent(path)).toHaveLength(1)
    await expect.element(paneButton('Nudged')).toBeDisabled()
  })
})

it.each([320, 390, 760])('fits at %ipx', async (width) => {
  await open(undefined, [width, PHONE[1]])
  await expect.poll(shownId).toBe('r7')
  await expect.element(pane().getByText('Latest comments')).toBeInTheDocument()
  expectNoSidewaysScroll()
})

/** The reviews as a server keeps them: changed by `change`. */
const change = (by: (r: Review.Request) => Review.Request | undefined) => {
  routes['GET /api/reviews'] = (call: FakeRequest) => {
    const list = reviewsAnswer(call)
    return { ...list, requests: list.requests.flatMap((r) => by(r) ?? []) }
  }
}
const without = (id: string) => change((r) => (r.id === id ? undefined : r))
const approvals = (sent: (path: string) => unknown[]) =>
  [3, 5, 7].flatMap((n) => sent(`/api/projects/acme/web/builds/${n}/snapshots/review`))

describe('a key acts on the review it was pressed for', () => {
  it("not on the neighbor of one that a live update took away, and the address isn't stale", async () => {
    const { queryClient, sent, search } = await open()
    await expect.poll(shownId).toBe('r7')
    without('r7')
    await queryClient.invalidateQueries()
    await expect.poll(shownId).not.toBe('r7')
    await key('{Shift>}a{/Shift}')
    await expect.element(page.getByText(/handled by someone else/)).toBeVisible()
    await new Promise((done) => setTimeout(done, 300))
    await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument()
    expect(approvals(sent)).toEqual([])
    await expect.poll(search).toMatchObject({ review: shownId() })
  })

  it.each([
    ['was rejected', { reviewStatus: 'rejected' as const }],
    ['failed', { status: 'error' as const }],
  ])("doesn't approve a build that %s: its brief has no Approve", async (_, over) => {
    change((r) => (r.id === 'r7' ? { ...r, build: { ...r.build, ...over } } : r))
    const { sent } = await open()
    await expect.poll(shownId).toBe('r7')
    await expect.element(paneButton('Approve')).not.toBeInTheDocument()
    await key('{Shift>}a{/Shift}')
    await drawerOf('Reviews')
      .getByRole('link', { name: /Redesign the checkout/ })
      .click({ button: 'right' })
    await expect.element(page.getByRole('menuitem', { name: 'Open review' })).toBeVisible()
    await expect.element(page.getByRole('menuitem', { name: 'Approve' })).not.toBeInTheDocument()
    expect(approvals(sent)).toEqual([])
    expect(shownId()).toBe('r7')
  })

  it('and the focus goes to the next heading when its button goes', async () => {
    routes['POST /api/projects/acme/web/builds/7/snapshots/review'] = { undo: UNDO }
    await open()
    await expect.poll(shownId).toBe('r7')
    paneButton('Approve').element().focus()
    await key('{Enter}')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Approve all' }).click()
    await expect.poll(shownId).toBe('r3')
    await expect.poll(focusedId).toBe('r3')
  })

  it('Enter opens it with the queue', async () => {
    const { href } = await open()
    await expect.poll(shownId).toBe('r7')
    await key('{Enter}')
    await expect.poll(href).toContain('/acme/web/builds/7')
    expect(useReviewQueueStore.getState().queue?.builds.map((b) => b.number)).toEqual([5, 7, 3])
  })
})

describe('the selection', () => {
  it('is in the address, also when nothing was chosen', async () => {
    const { search } = await open(REVIEWS)
    await expect.poll(shownId).toBe('r5')
    await expect.poll(search).toMatchObject({ review: 'r5' })
  })

  it('stays when its group is folded, and J goes on into the open ones', async () => {
    routes['POST /api/projects/acme/web/review-requests/r5/snooze'] = { id: 'r5', undo: UNDO }
    await open(REVIEWS)
    await expect.poll(shownId).toBe('r5')
    await drawerOf('Reviews')
      .getByRole('button', { name: /^Overdue/ })
      .click()
    await expect
      .element(drawerOf('Reviews').getByRole('link', { name: /New header with search/ }))
      .not.toBeInTheDocument()
    expect(shownId()).toBe('r5')
    await key('h')
    await expect.element(page.getByRole('menuitem', { name: /^Tomorrow/ })).toBeVisible()
    await expect.element(page.getByText(/handled by someone else/)).not.toBeInTheDocument()
    await key('{Escape}')
    await expect.element(page.getByRole('menuitem', { name: /^Tomorrow/ })).not.toBeInTheDocument()
    await key('j')
    await expect.poll(shownId).toBe('r7')
  })
})

it("a nudge from a row's menu turns the page's button off, too", async () => {
  routes = scenes['reviews created']!.routes()
  const path = '/api/projects/acme/web/review-requests/r7/nudge'
  routes[`POST ${path}`] = { id: 'r7', nudged: true }
  await open(`${REVIEWS}?tab=created`)
  await expect.element(paneButton('Nudge Alan')).toBeVisible()
  await drawerOf('Reviews')
    .getByRole('link', { name: /Redesign the checkout/ })
    .click({ button: 'right' })
  await page.getByRole('menuitem', { name: /^Nudge/ }).click()
  await expect.element(paneButton('Nudged')).toBeDisabled()
})

describe("a phone's own history", () => {
  afterEach(leaveHistory)

  it('Back from a review goes to the one before it', async () => {
    await openNextApp(REVIEWS, routes, PHONE, true)
    await expect.poll(shownId).toBe('r5')
    await expect.poll(() => window.location.search).toContain('review=r5')
    await page
      .getByRole('button', { name: /list|Reviews/ })
      .first()
      .click()
    await sheetOf('Reviews')
      .getByRole('link', { name: /Redesign the checkout/ })
      .click()
    await expect.poll(shownId).toBe('r7')
    window.history.back()
    await expect.poll(shownId).toBe('r5')
    await new Promise((done) => setTimeout(done, 400))
    expect(window.location.search).toContain('review=r5')
  })
})

const question = () => page.getByRole('alertdialog', { name: 'Approve all 4 screenshots?' })
const confirm = () => question().getByRole('button', { name: 'Approve all' }).click()

describe('approving all of it', () => {
  const REVIEW = '/api/projects/acme/web/builds/7/snapshots/review'
  const BUILD = 'GET /api/projects/acme/web/builds/7'
  const COUNTED = [
    'checkout / payment',
    'checkout / address',
    'checkout / receipt',
    'checkout / legacy',
  ]
  const build = (again: (d: Build.DiffItem) => Build.DiffItem, more: Build.DiffItem[] = []) => {
    const detail = buildAnswer()
    routes[BUILD] = { ...detail, diffs: [...detail.diffs.map(again), ...more] }
  }
  beforeEach(() => {
    routes[`POST ${REVIEW}`] = { undo: UNDO }
  })

  it.each([
    ['the button', () => paneButton('Approve all').click()],
    ['Shift+A', () => key('{Shift>}a{/Shift}')],
    [
      "the row's menu",
      async () => {
        await drawerOf('Reviews')
          .getByRole('link', { name: /Redesign the checkout/ })
          .click({ button: 'right' })
        await page.getByRole('menuitem', { name: /^Approve/ }).click()
      },
    ],
  ])('%s asks first, and then approves the screenshots by name', async (_, press) => {
    const { sent } = await open()
    await expect.poll(shownId).toBe('r7')
    await press()
    await expect.element(question()).toBeVisible()
    await expect
      .element(
        question().getByText(/#7 Redesign the checkout.*The full comparisons are in the review/),
      )
      .toBeVisible()
    await expect.element(question().getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await key('{Shift>}{a>5/}{/Shift}')
    await expect.element(question()).toBeVisible()
    expect(sent(REVIEW)).toEqual([])
    expect(shownId()).toBe('r7')
    await confirm()
    await expect
      .poll(() => sent(REVIEW))
      .toEqual([
        {
          snapshotNames: COUNTED,
          decision: 'approved',
          // What the question was about, as the build had it just before.
          seen: buildAnswer()
            .diffs.filter((d) => COUNTED.includes(d.name))
            .map((d) => ({ name: d.name, comparison: d.id, decision: null })),
        },
      ])
    expect(sent('/api/projects/acme/web/builds/7/review')).toEqual([])
    await expect.poll(shownId).toBe('r3')
    await expect.element(page.getByText('Approved 4 screenshots of build #7')).toBeVisible()
  })

  it('sends nothing after Cancel', async () => {
    const { sent } = await open()
    await expect.poll(shownId).toBe('r7')
    await key('{Shift>}a{/Shift}')
    await question().getByRole('button', { name: 'Cancel' }).click()
    await expect.element(question()).not.toBeInTheDocument()
    expect(sent(REVIEW)).toEqual([])
    expect(shownId()).toBe('r7')
  })

  it('is about the comparisons it asked about, also when the same pictures were compared again', async () => {
    const { sent } = await open()
    await expect.poll(shownId).toBe('r7')
    await key('{Shift>}a{/Shift}')
    await expect.element(question()).toBeVisible()
    build((d) => ({ ...d, id: `again-${d.id}` }))
    await confirm()
    const ids = buildAnswer()
      .diffs.filter((d) => COUNTED.includes(d.name))
      .map((d) => ({ comparison: d.id }))
    await expect.poll(() => sent(REVIEW)).toMatchObject([{ seen: ids }])
  })

  it('says what the server left out, decided or compared again in that moment', async () => {
    routes[`POST ${REVIEW}`] = {
      undo: UNDO,
      leftOut: [
        {
          name: 'checkout / legacy',
          reason: 'decided_since',
          decision: { decision: 'rejected', by: 'Grace Hopper' },
        },
      ],
    }
    await open()
    await expect.poll(shownId).toBe('r7')
    await key('{Shift>}a{/Shift}')
    await confirm()
    await expect
      .element(
        page.getByText(
          'Approved 3 screenshots of build #7, but not checkout / legacy: it was rejected by Grace Hopper meanwhile',
        ),
      )
      .toBeVisible()
  })

  it('says so when nothing was left to approve', async () => {
    routes[`POST ${REVIEW}`] = {
      undo: null,
      leftOut: COUNTED.map((name) => ({ name, reason: 'compared_again', decision: null })),
    }
    await open()
    await expect.poll(shownId).toBe('r7')
    await key('{Shift>}a{/Shift}')
    await confirm()
    await expect
      .element(page.getByText('Nothing approved: 4 screenshots changed meanwhile'))
      .toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  })

  it('leaves out what arrived or was compared again since, and says so', async () => {
    const { sent } = await open()
    await expect.poll(shownId).toBe('r7')
    await key('{Shift>}a{/Shift}')
    await expect.element(question()).toBeVisible()
    build(
      (d) =>
        d.name === 'checkout / address' && d.head
          ? { ...d, head: { ...d.head, sha256: 'again' } }
          : d,
      [pictured('checkout / new', 'changed')],
    )
    await confirm()
    await expect
      .poll(() => sent(REVIEW))
      .toMatchObject([
        { snapshotNames: COUNTED.filter((n) => n !== 'checkout / address'), decision: 'approved' },
      ])
    await expect
      .element(page.getByText(/Approved 3 screenshots.*2 screenshots still need a decision/))
      .toBeVisible()
    expect(shownId()).toBe('r7')
  })
})

const unchanged = (): Build.Detail => {
  const d = buildAnswer()
  return {
    ...d,
    build: {
      ...d.build,
      conclusion: 'no_changes',
      reviewStatus: 'pending',
      completedAt: '2027-01-01T10:00:00.000Z',
    },
    diffs: d.diffs.filter((i) => i.status === 'unchanged'),
  }
}
const wholeQuestion = () => page.getByRole('alertdialog', { name: 'Approve build #7?' })

describe('a build without changes, where a person decides', () => {
  const WHOLE = '/api/projects/acme/web/builds/7/review'
  const NAMES = '/api/projects/acme/web/builds/7/snapshots/review'
  beforeEach(() => {
    routes['GET /api/projects/acme/web/builds/7'] = unchanged()
    routes[`POST ${WHOLE}`] = { undo: UNDO }
  })

  it('is approved as a build, after a question that says so', async () => {
    const { sent } = await open()
    await expect.poll(shownId).toBe('r7')
    await key('{Shift>}a{/Shift}')
    await expect.element(wholeQuestion().getByText(/It has no changed screenshots/)).toBeVisible()
    expect(sent(WHOLE)).toEqual([])
    await wholeQuestion().getByRole('button', { name: 'Approve' }).click()
    await expect
      .poll(() => sent(WHOLE))
      .toEqual([
        {
          state: 'approved',
          seen: { completedAt: unchanged().build.completedAt, decision: null },
        },
      ])
    await expect.element(page.getByText('Approved build #7')).toBeVisible()
    await expect.poll(shownId).toBe('r3')
  })

  it("isn't approved when changes have arrived since", async () => {
    const { sent } = await open()
    await expect.poll(shownId).toBe('r7')
    await key('{Shift>}a{/Shift}')
    await expect.element(wholeQuestion()).toBeVisible()
    routes['GET /api/projects/acme/web/builds/7'] = buildAnswer()
    await wholeQuestion().getByRole('button', { name: 'Approve' }).click()
    await expect.element(page.getByText(/Nothing approved: build #7 changed/)).toBeVisible()
    expect([...sent(WHOLE), ...sent(NAMES)]).toEqual([])
    expect(shownId()).toBe('r7')
  })
})

describe('the question', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("doesn't open over the next item", async () => {
    const { queryClient } = await open()
    await expect.poll(shownId).toBe('r7')
    await expect.element(paneButton('Approve all 4')).toBeVisible()
    const slow = deferred()
    let requests = 0
    routes['GET /api/projects/acme/web/builds/7'] = async () => {
      requests += 1
      await slow.promise
      return buildAnswer()
    }
    await key('{Shift>}a{/Shift}')
    await expect.poll(() => requests).toBe(1)
    await key('j')
    await expect.poll(shownId).toBe('r3')
    slow.resolve()
    await expect.poll(() => queryClient.isFetching()).toBe(0)
    await new Promise((done) => setTimeout(done, 200))
    await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('says at once that there is no connection, and never opens later', async () => {
    await open()
    await expect.poll(shownId).toBe('r7')
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await key('{Shift>}a{/Shift}')
    await expect.element(page.getByText(/You're offline/)).toBeVisible()
    online.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await new Promise((done) => setTimeout(done, 300))
    await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument()
  })

  it.each(['{Enter}', ' ', '{Escape}'])('gives the focus back after %j', async (press) => {
    await open()
    await expect.poll(shownId).toBe('r7')
    await expect.element(paneButton('Approve all 4')).toBeVisible()
    await key('{Shift>}a{/Shift}')
    await expect.element(question().getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await key(press)
    await expect.element(question()).not.toBeInTheDocument()
    await expect.poll(focusedId).toBe('r7')
    paneButton('Approve all 4').element().focus()
    await key('{Enter}')
    await expect.element(question().getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await key(press)
    await expect.element(paneButton('Approve all 4')).toHaveFocus()
  })
})
