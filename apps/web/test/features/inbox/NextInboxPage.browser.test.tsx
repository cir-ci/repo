import type { Build, Inbox } from '@circi/api'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { spanText } from '#features/reviews/review-facts.ts'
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
  PHONE,
  sheetOf,
} from '#test/support/next-app.tsx'
import { expectNoSidewaysScroll } from '#test/support/overflow.ts'
import { expectOnePrimaryPerArea } from '#test/support/primary-buttons.ts'

import { HOUR, inboxItem, pictured } from '../../../visual/data.ts'
import { inboxAnswer, nextRoutes } from '../../../visual/next-data.ts'
import { buildAnswer } from '../../../visual/queue-data.ts'

const UNDO = { id: 'u1', expiresAt: '2099-01-01T00:00:00.000Z' }
const READ = { id: 'n1', readAt: '2026-11-01T00:00:00.000Z', snoozedUntil: null }

let routes: Record<string, unknown>
beforeEach(() => {
  routes = {
    ...nextRoutes(),
    'POST /api/inbox/n1/read': READ,
    'POST /api/inbox/n2/read': { ...READ, id: 'n2' },
    'POST /api/inbox/n4/read': { ...READ, id: 'n4' },
    'POST /api/inbox/n3/read': { ...READ, id: 'n3' },
  }
})
const open = (url = '/inbox?item=n1', size?: [number, number]) => openNextApp(url, routes, size)
const key = (keys: string) => userEvent.keyboard(keys)
const shownId = () =>
  document.querySelector<HTMLElement>('#content [data-row-id]')?.dataset['rowId']

describe('the notification in the pane', () => {
  it('says what it is about, with one primary button', async () => {
    await open()
    await expect.element(heading(/#7 Redesign the checkout/)).toBeVisible()
    await expect
      .element(pane().getByText('Grace Hopper requested your review of build #7'))
      .toBeVisible()
    await expect.element(paneButton('Approve')).toBeVisible()
    expectOnePrimaryPerArea()
  })

  it("doesn't say there is nothing while the rail counts unread ones in Everything", async () => {
    routes['GET /api/inbox'] = (call: FakeRequest) => {
      const all = inboxAnswer(call)
      return call.search.includes('everything') ? all : { ...all, items: [], unread: 2 }
    }
    const { search } = await open('/inbox')
    await expect.element(pane().getByText('2 unread in Everything.')).toBeVisible()
    await paneButton('Show everything').click()
    await expect.poll(search).toMatchObject({ tab: 'everything' })
    await expect.poll(shownId).toBeTruthy()
  })

  it('counts the days until it is due as Reviews does', async () => {
    const dueAt = new Date(Date.now() + 47.5 * HOUR).toISOString()
    routes['GET /api/inbox'] = (call: FakeRequest) => ({
      ...inboxAnswer(call),
      items: [inboxItem('n1', HOUR, { request: { dueAt, overdueByMs: 0 } })],
    })
    await open()
    await expect.element(pane().getByText(`Due in ${spanText(47 * HOUR)}`)).toBeVisible()
  })

  it('goes to the next with J and back with K, and the drawer follows', async () => {
    const { search } = await open()
    await expect.poll(shownId).toBe('n1')
    await key('j')
    await expect.poll(shownId).toBe('n3')
    await expect.poll(markedRows).toEqual([expect.stringContaining('Is the wider button')])
    await expect.poll(search).toMatchObject({ item: 'n3' })
    await key('k')
    await expect.poll(shownId).toBe('n1')
  })

  it('is read once it stayed, and stays unread after it was marked unread again', async () => {
    let readAt: string | null = null
    const item = inboxItem('n1', HOUR, {})
    routes['GET /api/inbox'] = (): Inbox.List => ({
      tab: 'for-you',
      unread: readAt ? 0 : 1,
      items: [{ ...item, readAt }],
    })
    routes['POST /api/inbox/n1/read'] = ({ body }: FakeRequest) => {
      readAt = JSON.stringify(body).includes('true') ? READ.readAt : null
      return { ...READ, readAt }
    }
    const { sent } = await open()
    await expect.poll(() => sent('/api/inbox/n1/read')).toEqual([{ read: true }])
    await paneButton('Mark unread').click()
    await expect.poll(() => sent('/api/inbox/n1/read')).toEqual([{ read: true }, { read: false }])
    await new Promise((done) => setTimeout(done, 700))
    expect(sent('/api/inbox/n1/read')).toHaveLength(2)
  })

  it("doesn't read the ones J runs past", async () => {
    const { sent } = await open()
    await expect.poll(shownId).toBe('n1')
    await key('jj')
    await expect.poll(shownId).toBe('n2')
    await new Promise((done) => setTimeout(done, 700))
    expect(sent('/api/inbox/n3/read')).toEqual([])
  })

  it('says so when a link names one that is gone', async () => {
    await open('/inbox?item=nope')
    await expect.element(pane().getByText("That notification isn't here")).toBeVisible()
  })
})

describe('dealing with it', () => {
  it('snoozes the one on screen, shows the next at once, and can be undone', async () => {
    routes['POST /api/inbox/n1/snooze'] = { ...READ, snoozedUntil: 'x', undo: UNDO }
    routes['POST /api/inbox/undo/u1'] = { undone: true }
    const { sent } = await open()
    await expect.poll(shownId).toBe('n1')
    await key('h')
    await page.getByRole('menuitem', { name: /^Tomorrow/ }).click()
    await expect.poll(shownId).toBe('n3')
    await expect.poll(() => sent('/api/inbox/n1/snooze')).toEqual([{ choice: 'tomorrow' }])
    // The keyboard goes on from the next one.
    await expect
      .poll(() => document.activeElement?.closest<HTMLElement>('[data-row-id]')?.dataset['rowId'])
      .toBe('n3')
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => sent('/api/inbox/undo/u1')).toHaveLength(1)
  })

  it('brings it back and says so when the change could not be saved', async () => {
    routes['DELETE /api/inbox/n1'] = () => json({ error: 'The server is busy' }, 500)
    const { sent } = await open()
    await expect.poll(shownId).toBe('n1')
    await paneButton('Delete').click()
    await expect.poll(shownId).toBe('n3')
    await expect.poll(() => sent('/api/inbox/n1', 'DELETE')).toHaveLength(1)
    await expect
      .element(page.getByRole('dialog', { name: /Couldn't remove the notice/ }))
      .toBeVisible()
    await expect
      .element(drawerOf('Inbox').getByRole('link', { name: /asked you to review/ }))
      .toBeVisible()
  })

  it('unsnoozes in the Snoozed tab', async () => {
    routes['POST /api/inbox/n9/unsnooze'] = () => {
      routes['GET /api/inbox'] = { tab: 'snoozed', unread: 0, items: [] }
      return { id: 'n9', readAt: null, snoozedUntil: null }
    }
    routes['POST /api/inbox/n9/read'] = { ...READ, id: 'n9' }
    const { sent } = await open('/inbox?tab=snoozed')
    await expect.poll(shownId).toBe('n9')
    await paneButton('Unsnooze').click()
    await expect.poll(() => sent('/api/inbox/n9/unsnooze')).toHaveLength(1)
    await expect.element(pane().getByText('Nothing is snoozed')).toBeVisible()
  })
})

describe("the drawer's rows", () => {
  it('act on the row that was pressed, not on the one in the pane', async () => {
    routes['DELETE /api/inbox/n3'] = { id: 'n3', undo: UNDO }
    const { sent } = await open()
    await expect.poll(shownId).toBe('n1')
    await drawerOf('Inbox')
      .getByRole('link', { name: /Is the wider button/ })
      .click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await expect.poll(() => sent('/api/inbox/n3', 'DELETE')).toHaveLength(1)
    expect(shownId()).toBe('n1')
  })

  it('can be searched with /', async () => {
    const { search } = await open()
    await expect.poll(shownId).toBe('n1')
    await key('/')
    await expect.poll(() => document.activeElement?.tagName).toBe('INPUT')
    await key('wider')
    await expect.poll(search).toMatchObject({ q: 'wider' })
    await expect.poll(shownId).toBe('n3')
    await expect.poll(() => markedRows().length).toBe(1)
  })
})

describe('on a phone', () => {
  it('waits for a choice, then shows it with the rest of its actions in a menu', async () => {
    const { sent } = await open('/inbox', PHONE)
    await expect.element(pane().getByText('Choose a notification')).toBeVisible()
    expect(sent('/api/inbox/n1/read')).toEqual([])
    await paneButton('Open the list').click()
    await sheetOf('Inbox')
      .getByRole('link', { name: /Is the wider button/ })
      .click()
    await expect.poll(shownId).toBe('n3')
    await pane().getByRole('button', { name: 'More actions' }).click()
    await expect.element(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible()
  })

  it.each([320, 390, 760])('fits at %ipx', async (width) => {
    await open('/inbox?item=n1', [width, 800])
    await expect.poll(shownId).toBe('n1')
    expectNoSidewaysScroll()
  })
})

/** The Inbox as a server keeps it: without the ones that were removed. */
const inboxWithout = (...gone: string[]) => {
  routes['GET /api/inbox'] = (call: FakeRequest) => {
    const list = inboxAnswer(call)
    return { ...list, items: list.items.filter((i) => !gone.includes(i.id)) }
  }
}

describe('a live update', () => {
  it("takes the notification away: the next key doesn't delete its neighbor", async () => {
    const { queryClient, sent } = await open()
    await expect.poll(shownId).toBe('n1')
    inboxWithout('n1')
    await queryClient.invalidateQueries()
    await expect.poll(shownId).toBe('n3')
    await key('{Backspace}')
    await expect.element(page.getByText(/handled by someone else/)).toBeVisible()
    expect(sent('/api/inbox/n3', 'DELETE')).toEqual([])
  })

  it('only the server says that a linked one is gone, not the list from before', async () => {
    const { router, queryClient } = await open()
    await expect.poll(shownId).toBe('n1')
    await router.navigate({
      to: '/workspaces/$workspace/reviews',
      params: { workspace: 'acme' },
      search: { tab: 'for-you' },
    })
    await expect.element(heading(/#5/)).toBeVisible()
    const gate = deferred()
    routes['GET /api/inbox'] = async (call: FakeRequest) => {
      await gate.promise
      const list = inboxAnswer(call)
      return { ...list, items: [inboxItem('n50', HOUR, {}), ...list.items] }
    }
    routes['POST /api/inbox/n50/read'] = { ...READ, id: 'n50' }
    await queryClient.invalidateQueries({ refetchType: 'none' })
    await router.navigate({ to: '/inbox', search: { tab: 'for-you', item: 'n50' } })
    await expect.element(drawerOf('Inbox').getByRole('link', { name: /wider/ })).toBeVisible()
    await expect.element(pane().getByText("That notification isn't here")).not.toBeInTheDocument()
    gate.resolve()
    await expect.poll(shownId).toBe('n50')
  })
})

it("takes the notification away: Shift+A doesn't ask about its neighbor", async () => {
  routes['GET /api/inbox'] = { ...inboxAnswerOf(), items: TWO }
  const { queryClient } = await open()
  await expect.poll(shownId).toBe('n1')
  routes['GET /api/inbox'] = { ...inboxAnswerOf(), items: TWO.slice(1) }
  await queryClient.invalidateQueries()
  await expect.poll(shownId).toBe('n4')
  await expect.element(paneButton('Approve')).toBeVisible()
  await key('{Shift>}a{/Shift}')
  await expect.element(page.getByText(/handled by someone else/)).toBeVisible()
  await new Promise((done) => setTimeout(done, 300))
  await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument()
})

describe('the focus', () => {
  it('goes to the heading when Undo takes its toast away', async () => {
    routes['POST /api/inbox/n1/snooze'] = () => {
      inboxWithout('n1')
      return { ...READ, snoozedUntil: 'x', undo: UNDO }
    }
    routes['POST /api/inbox/undo/u1'] = () => {
      inboxWithout()
      return { undone: true }
    }
    await open()
    await expect.poll(shownId).toBe('n1')
    await key('h')
    await page.getByRole('menuitem', { name: /^Tomorrow/ }).click()
    await expect.poll(shownId).toBe('n3')
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect.element(page.getByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
    await expect.poll(focusedId).toBe(shownId())
  })

  it("follows J from the drawer's row to the next row", async () => {
    await open()
    await expect.poll(shownId).toBe('n1')
    drawerOf('Inbox')
      .getByRole('link', { name: /asked you to review/ })
      .element()
      .focus()
    await key('j')
    await expect.poll(() => document.activeElement?.textContent).toContain('Is the wider button')
  })
})

/** Two that both ask for a review. */
const TWO = [inboxItem('n1', HOUR, {}), inboxItem('n4', 2 * HOUR, {})]
const inboxAnswerOf = () => ({ tab: 'for-you', unread: 2 })

const field = () => pane().getByRole('textbox', { name: 'Reply' })
/** With the comment a reply answers. */
const asked = (i: Inbox.Item) =>
  i.id === 'n3' ? { ...i, payload: { ...i.payload, commentId: 'c1' } } : i

const write = async () => {
  routes['GET /api/inbox'] = (call: FakeRequest) => {
    const list = inboxAnswer(call)
    return { ...list, items: list.items.map(asked) }
  }
  const app = await open('/inbox?item=n3')
  await expect.poll(shownId).toBe('n3')
  await field().fill('Yes, on purpose')
  return app
}

describe('a reply', () => {
  const COMMENTS = '/api/projects/acme/web/builds/7/comments'
  it('is kept when it could not be sent, also after moving on', async () => {
    const answer = deferred<Response>()
    routes[`POST ${COMMENTS}`] = () => answer.promise
    const { sent } = await write()
    await key('{Control>}{Enter}{/Control}')
    await expect.poll(() => sent(COMMENTS)).toHaveLength(1)
    await drawerOf('Inbox')
      .getByRole('link', { name: /asked you to review/ })
      .click()
    await expect.poll(shownId).toBe('n1')
    answer.resolve(json({ error: 'The server is busy' }, 500))
    await expect.element(page.getByRole('dialog', { name: /Couldn't send/ })).toBeVisible()
    await drawerOf('Inbox')
      .getByRole('link', { name: /Is the wider button/ })
      .click()
    await expect.element(field()).toHaveValue('Yes, on purpose')
  })

  it('says it was sent, also after moving on, and the field is empty again', async () => {
    const answer = deferred<{ id: string }>()
    routes[`POST ${COMMENTS}`] = () => answer.promise
    const { sent } = await write()
    await key('{Control>}{Enter}{/Control}')
    await expect.poll(() => sent(COMMENTS)).toHaveLength(1)
    await drawerOf('Inbox')
      .getByRole('link', { name: /asked you to review/ })
      .click()
    await expect.poll(shownId).toBe('n1')
    answer.resolve({ id: 'c9' })
    await expect.element(page.getByText(/^Reply sent to/)).toBeVisible()
    await drawerOf('Inbox')
      .getByRole('link', { name: /Is the wider button/ })
      .click()
    await expect.element(field()).toHaveValue('')
  })
})

it('a link that is gone, with a find text, says so and leads on', async () => {
  await open('/inbox?item=nope&q=wider')
  await expect.element(pane().getByText("That notification isn't here")).toBeVisible()
  await expect.element(paneButton('Open the list')).not.toBeInTheDocument()
  await paneButton('Go to the first notification').click()
  await expect.poll(shownId).toBe('n3')
})

describe("a phone's own history", () => {
  afterEach(leaveHistory)

  it('Back from a notification goes to the choice, and a link is still followed', async () => {
    await openNextApp('/inbox', routes, PHONE, true)
    await paneButton('Open the list').click()
    await sheetOf('Inbox')
      .getByRole('link', { name: /Is the wider button/ })
      .click()
    await expect.poll(shownId).toBe('n3')
    await expect.poll(() => window.location.search).toContain('item=n3')
    window.history.back()
    await expect.element(pane().getByText('Choose a notification')).toBeVisible()
    // Longer than it takes to write the address.
    await new Promise((done) => setTimeout(done, 400))
    expect(window.location.search).not.toContain('item')
    window.history.forward()
    await expect.poll(shownId).toBe('n3')
  })

  it('has its bar on one line', async () => {
    await open('/inbox?item=n1', PHONE)
    await expect.poll(shownId).toBe('n1')
    const tops = [
      ...pane()
        .element()
        .querySelectorAll(
          ':is([role="toolbar"], [aria-label="Notification actions"]) :is(a, button)',
        ),
    ].map((e) => Math.round(e.getBoundingClientRect().top))
    expect(tops).toHaveLength(3)
    expect(new Set(tops).size).toBe(1)
    await pane().getByRole('button', { name: 'More actions' }).click()
    await expect.element(page.getByRole('menuitem', { name: 'Snooze until a date' })).toBeVisible()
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
        await drawerOf('Inbox')
          .getByRole('link', { name: /asked you to review/ })
          .click({ button: 'right' })
        await page.getByRole('menuitem', { name: /^Approve/ }).click()
      },
    ],
  ])('%s asks first, and then approves the screenshots by name', async (_, press) => {
    const { sent } = await open()
    await expect.poll(shownId).toBe('n1')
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
    expect(shownId()).toBe('n1')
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
    await expect.poll(shownId).toBe('n3')
    await expect.element(page.getByText('Approved 4 screenshots of build #7')).toBeVisible()
  })

  it('sends nothing after Cancel', async () => {
    const { sent } = await open()
    await expect.poll(shownId).toBe('n1')
    await key('{Shift>}a{/Shift}')
    await question().getByRole('button', { name: 'Cancel' }).click()
    await expect.element(question()).not.toBeInTheDocument()
    expect(sent(REVIEW)).toEqual([])
    expect(shownId()).toBe('n1')
  })

  it('is about the comparisons it asked about, also when the same pictures were compared again', async () => {
    const { sent } = await open()
    await expect.poll(shownId).toBe('n1')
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
    await expect.poll(shownId).toBe('n1')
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
    await expect.poll(shownId).toBe('n1')
    await key('{Shift>}a{/Shift}')
    await confirm()
    await expect
      .element(page.getByText('Nothing approved: 4 screenshots changed meanwhile'))
      .toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  })

  it('leaves out what arrived or was compared again since, and says so', async () => {
    const { sent } = await open()
    await expect.poll(shownId).toBe('n1')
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
    expect(shownId()).toBe('n1')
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
    await expect.poll(shownId).toBe('n1')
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
    await expect.poll(shownId).toBe('n3')
  })

  it("isn't approved when changes have arrived since", async () => {
    const { sent } = await open()
    await expect.poll(shownId).toBe('n1')
    await key('{Shift>}a{/Shift}')
    await expect.element(wholeQuestion()).toBeVisible()
    routes['GET /api/projects/acme/web/builds/7'] = buildAnswer()
    await wholeQuestion().getByRole('button', { name: 'Approve' }).click()
    await expect.element(page.getByText(/Nothing approved: build #7 changed/)).toBeVisible()
    expect([...sent(WHOLE), ...sent(NAMES)]).toEqual([])
    expect(shownId()).toBe('n1')
  })
})

describe('the question', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("doesn't open over the next item", async () => {
    const { queryClient } = await open()
    await expect.poll(shownId).toBe('n1')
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
    await expect.poll(shownId).toBe('n3')
    slow.resolve()
    await expect.poll(() => queryClient.isFetching()).toBe(0)
    await new Promise((done) => setTimeout(done, 200))
    await expect.element(page.getByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('says at once that there is no connection, and never opens later', async () => {
    await open()
    await expect.poll(shownId).toBe('n1')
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
    await expect.poll(shownId).toBe('n1')
    await expect.element(paneButton('Approve all 4')).toBeVisible()
    await key('{Shift>}a{/Shift}')
    await expect.element(question().getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await key(press)
    await expect.element(question()).not.toBeInTheDocument()
    await expect.poll(focusedId).toBe('n1')
    paneButton('Approve all 4').element().focus()
    await key('{Enter}')
    await expect.element(question().getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await key(press)
    await expect.element(paneButton('Approve all 4')).toHaveFocus()
  })
})
