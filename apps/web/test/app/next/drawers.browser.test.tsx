import { createMemoryHistory } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { createAppRouter } from '#app/router.tsx'
import { REST_MS } from '#lib/use-resting-write.ts'
import { deferred, fakeFetch, type FakeRequest, json } from '#test/support/fetch.ts'
import { renderPage } from '#test/support/render.tsx'

import { nextRoutes } from '../../../visual/next-data.ts'

let answers: Record<string, unknown>
beforeEach(() => {
  answers = nextRoutes()
})

async function open(url: string) {
  const calls = fakeFetch(answers)
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [url] }) })
  const rendered = await renderPage(null, { router, design: 'next', viewport: [1280, 800] })
  return { ...rendered, router, calls, href: () => router.state.location.href }
}

const drawer = (name: string) => page.getByRole('complementary', { name: `${name} drawer` })
const list = (name: string, title: string) => drawer(name).getByRole('list', { name: title })
const empty = (title: string) => page.getByRole('heading', { level: 3, name: title })

const field = () => drawer('Search').getByRole('searchbox', { name: 'Search' })

const right = (el: Element) => el.getBoundingClientRect().right

/** The rows the drawer marks as the open item. */
const marked = () =>
  [...document.querySelectorAll('[data-drawer] [aria-current="true"]')].map((e) => e.textContent)

/** The Inbox with `count` notifications, n1 first. */
const fullInbox = (count: number) => {
  const before = answers['GET /api/inbox']
  const whole = typeof before === 'function' ? before({ search: '' }) : undefined
  const items = Array.from({ length: count }, (_, i) => ({ ...whole.items[0], id: `n${i + 1}` }))
  answers['GET /api/inbox'] = { ...whole, items }
}

/** What the page wrote to the address, newest last. */
const writes = (router: ReturnType<typeof createAppRouter>) =>
  vi.spyOn(router.history, 'replace').mock.calls

/** Presses J once more at the moment the page writes the address, before the router has drawn it. */
const pressDuringWrite = (router: ReturnType<typeof createAppRouter>) => {
  const replace = router.history.replace
  vi.spyOn(router.history, 'replace').mockImplementationOnce((...args) => {
    replace(...args)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'j' }))
  })
}

/** Which row of the drawer is marked, and which one the page shows as selected. */
const markedAt = () =>
  [...document.querySelectorAll('[data-drawer] li a')].findIndex((a) =>
    a.hasAttribute('aria-current'),
  )
const selectedAt = () =>
  [...document.querySelectorAll('[data-panel] [data-row-id]')].findIndex((row) =>
    row.querySelector('[aria-current], [aria-pressed="true"], [data-selected]'),
  )

/** A workspace with more flaky screenshots than one answer holds, so the other kinds aren't in it. */
const crowd = () => {
  const whole = answers['GET /api/workspaces/acme/triage']
  const all = typeof whole === 'function' ? whole() : undefined
  const [hero, carousel, pricing, failed] = all.items
  const answer = (items: unknown[], next: string | null = null) => ({ ...all, items, next })
  answers['GET /api/workspaces/acme/triage'] = (call: FakeRequest) => {
    const search = new URLSearchParams(call.search)
    if (search.get('kind') === 'no_baseline') return answer([pricing])
    if (search.get('kind') === 'failed') return answer([failed])
    if (search.get('kind') === 'flaky')
      return search.get('cursor') === 'two' ? answer([carousel]) : answer([hero], 'two')
    return answer([hero], 'rest')
  }
}

const flakyCard = () =>
  document.querySelector('[data-report="flaky"]')?.getBoundingClientRect().top ?? 9999
const openRow = () => document.querySelector('[data-drawer] [aria-current="page"]')

/** The part of the drawer that scrolls. */
const scroller = () => document.querySelector('[data-drawer] [class*="_body_"]')

describe('Home', () => {
  it('lists pinned views with their counts, favorites, and projects with what waits', async () => {
    await open('/')
    const home = drawer('Home')
    await expect.element(home.getByRole('link', { name: /Waiting for me.*4 builds/ })).toBeVisible()
    await expect.element(home.getByRole('link', { name: /Failing on main.*100\+/ })).toBeVisible()
    await expect.element(home.getByRole('link', { name: /Docs.*1 needs review/ })).toBeVisible()
    await expect
      .element(home.getByRole('link', { name: /Everything from release/ }))
      .not.toBeInTheDocument()
    await home.getByRole('button', { name: 'All views' }).click()
    await expect.element(home.getByRole('link', { name: /Everything from release/ })).toBeVisible()
  })

  it('marks one row as the open page', async () => {
    await open('/acme/web')
    await expect.element(drawer('Home').getByRole('link', { name: /^Builds/ })).toBeVisible()
    await expect
      .poll(() => document.querySelectorAll('[data-drawer] [aria-current="page"]').length)
      .toBe(1)
  })

  it('leaves out what only managers can open', async () => {
    const before = answers['GET /api/workspaces/acme/sidebar']
    answers['GET /api/workspaces/acme/sidebar'] = () => ({
      ...(typeof before === 'function' ? before() : {}),
      canManage: false,
    })
    await open('/acme/web')
    await expect.element(drawer('Home').getByRole('link', { name: 'Members' })).toBeVisible()
    await Promise.all(
      ['Integrations', 'Settings'].map((name) =>
        expect.element(drawer('Home').getByRole('link', { name })).not.toBeInTheDocument(),
      ),
    )
  })
})

describe('Inbox', () => {
  it('names builds by title, or by number without one, and says what is unread', async () => {
    await open('/inbox')
    const rows = list('Inbox', 'Notifications')
    await expect
      .element(
        rows.getByRole('link', { name: /Unread\. #7 Redesign the checkout.*asked you to review/ }),
      )
      .toBeVisible()
    await expect
      .element(rows.getByRole('link', { name: /^Build #5.*Alan rejected it/ }))
      .toBeVisible()
  })

  it('shares its tabs with the page', async () => {
    const { href } = await open('/inbox')
    await drawer('Inbox').getByRole('button', { name: 'Snoozed 1' }).click()
    await expect.poll(href).toContain('/inbox?tab=snoozed')
    await expect
      .element(list('Inbox', 'Notifications').getByRole('link', { name: /Move the footer/ }))
      .toBeVisible()
  })

  it('marks everything read', async () => {
    answers['POST /api/inbox/read-all'] = { marked: 2 }
    const { calls } = await open('/inbox')
    await drawer('Inbox').getByRole('button', { name: 'Mark all read' }).click()
    await expect.poll(() => calls.some((c) => c.path === '/api/inbox/read-all')).toBe(true)
  })

  it('says so when there is nothing', async () => {
    answers['GET /api/inbox'] = { tab: 'for-you', unread: 0, items: [] }
    await open('/inbox')
    await expect.element(empty("You're caught up")).toBeVisible()
  })

  it('offers to try again when it cannot load', async () => {
    answers['GET /api/inbox'] = () => json({ error: 'The server is busy' }, 500)
    await open('/inbox')
    await expect.element(drawer('Inbox').getByRole('button', { name: 'Try again' })).toBeVisible()
    answers['GET /api/inbox'] = nextRoutes()['GET /api/inbox']
    await drawer('Inbox').getByRole('button', { name: 'Try again' }).click()
    await expect.element(list('Inbox', 'Notifications')).toBeVisible()
  })

  it('announces that it loads', async () => {
    const gate = deferred()
    const answer = answers['GET /api/inbox']
    answers['GET /api/inbox'] = async (call: FakeRequest) => {
      await gate.promise
      return typeof answer === 'function' ? answer(call) : undefined
    }
    await open('/inbox')
    await expect.poll(() => document.body.textContent).toContain('Loading your inbox')
    gate.resolve()
    await expect.element(list('Inbox', 'Notifications')).toBeVisible()
  })
})

describe('Inbox and its page', () => {
  it('mark the same notification after J', async () => {
    const { href } = await open('/inbox')
    await expect.poll(href).toContain('item=n1')
    await expect.poll(marked).toEqual([expect.stringContaining('asked you to review')])
    await userEvent.keyboard('j')
    await expect.poll(href).toContain('item=n3')
    await expect.poll(marked).toEqual([expect.stringContaining('Is the wider button')])
  })

  it('a click in the drawer opens it in the page and marks it read', async () => {
    answers['POST /api/inbox/n3/read'] = { id: 'n3', readAt: '2026-11-01T00:00:00.000Z' }
    const { calls, href } = await open('/inbox')
    await expect.poll(href).toContain('item=n1')
    await list('Inbox', 'Notifications')
      .getByRole('link', { name: /Is the wider button/ })
      .click()
    await expect.poll(href).toContain('item=n3')
    await expect
      .poll(() => calls.filter((c) => c.path === '/api/inbox/n3/read').map((c) => c.body))
      .toEqual([{ read: true }])
    await expect.poll(marked).toEqual([expect.stringContaining('Is the wider button')])
  })
})

describe('a held J', () => {
  it('writes the address once it rests, while page and drawer are at the same row at once', async () => {
    fullInbox(30)
    const { router, href } = await open('/inbox')
    await expect.poll(href).toContain('item=n1')
    const written = writes(router)
    // The clock stands still, so that how fast the keys arrive doesn't matter.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => void vi.useRealTimers())
    await userEvent.keyboard('j'.repeat(20))
    // Before the address says so.
    expect([markedAt(), selectedAt()]).toEqual([20, 20])
    expect(written).toEqual([])
    vi.advanceTimersByTime(REST_MS)
    await expect.poll(href).toContain('item=n21')
    expect(written).toHaveLength(1)
  })

  it('goes on from where it is when the address catches up with an earlier step', async () => {
    const { router, href } = await open('/inbox')
    await expect.poll(href).toContain('item=n1')
    pressDuringWrite(router)
    await userEvent.keyboard('j')
    await expect.poll(href).toContain('item=n2')
    await expect.poll(markedAt).toBe(2)
    expect(selectedAt()).toBe(2)
  })

  it('leaves the address alone once another page is open', async () => {
    fullInbox(20)
    const { router, href } = await open('/inbox')
    await expect.poll(href).toContain('item=n1')
    await userEvent.keyboard('jj')
    await router.navigate({
      to: '/workspaces/$workspace/reviews',
      params: { workspace: 'acme' },
      search: { tab: 'for-you' },
    })
    await new Promise((done) => setTimeout(done, 300))
    expect(href()).toMatch(/^\/workspaces\/acme\/reviews/)
    expect(href()).not.toContain('item=')
  })

  it('another key finds the address up to date: Back returns to the item it was pressed on', async () => {
    const { router, href } = await open('/inbox')
    await expect.poll(href).toContain('item=n1')
    await userEvent.keyboard('j{Enter}')
    await expect.poll(href).not.toContain('/inbox')
    router.history.back()
    await expect.poll(href).toContain('item=n3')
    await expect.poll(marked).toEqual([expect.stringContaining('Is the wider button')])
  })
})

describe('a link to a notification that is not there', () => {
  it('says so, keeps the address and reads no other', async () => {
    const { calls, href } = await open('/inbox?item=zzz')
    await expect.element(page.getByText("That notification isn't here.")).toBeVisible()
    await new Promise((done) => setTimeout(done, 300))
    expect(href()).toContain('item=zzz')
    expect(marked()).toEqual([])
    expect(selectedAt()).toBe(-1)
    expect(calls.filter((c) => c.path.endsWith('/read'))).toEqual([])
    await userEvent.keyboard('j')
    await expect.poll(href).toContain('item=n1')
    await expect.element(page.getByText("That notification isn't here.")).not.toBeInTheDocument()
  })

  it('says so in an empty inbox too', async () => {
    fullInbox(0)
    await open('/inbox?item=zzz')
    await expect.element(page.getByText("That notification isn't here.")).toBeVisible()
  })
})

describe('Reviews', () => {
  it('marks the review the page shows, also before anyone chose', async () => {
    await open('/workspaces/acme/reviews')
    await expect.poll(marked).toHaveLength(1)
    const [first] = marked()
    await userEvent.keyboard('j')
    await expect.poll(marked).not.toEqual([first])
    expect(marked()).toHaveLength(1)
  })

  it('puts the overdue first, and leaves out other workspaces', async () => {
    const answer = answers['GET /api/reviews']
    answers['GET /api/reviews'] = (call: FakeRequest) => {
      const mine = typeof answer === 'function' ? answer(call) : undefined
      const [first] = mine.requests
      return first
        ? {
            ...mine,
            requests: [
              ...mine.requests,
              { ...first, id: 'x', workspace: { slug: 'globex', name: 'Globex' } },
            ],
          }
        : mine
    }
    await open('/workspaces/acme/reviews')
    await expect
      .element(list('Reviews', 'Overdue').getByRole('link', { name: /#5 New header.*6h over/ }))
      .toBeVisible()
    expect(list('Reviews', 'Overdue').getByRole('link').elements()).toHaveLength(1)
    expect(list('Reviews', 'On time').getByRole('link').elements()).toHaveLength(2)
    await expect
      .element(drawer('Reviews').getByRole('button', { name: 'To review 3' }))
      .toHaveAttribute('aria-pressed', 'true')
  })

  it('draws no footprint for a build without one', async () => {
    await open('/workspaces/acme/reviews')
    const old = list('Reviews', 'On time').getByRole('link', { name: /Build #3/ })
    await expect.element(old).toBeVisible()
    expect(old.element().querySelector('svg[viewBox="0 0 80 50"]')).toBeNull()
  })

  it('says so when there is nothing', async () => {
    answers['GET /api/reviews'] = { tab: 'for-you', requests: [] }
    await open('/workspaces/acme/reviews')
    await expect.element(empty('Nothing to review')).toBeVisible()
    await drawer('Reviews').getByRole('button', { name: 'Created' }).click()
    await expect.element(empty('Nothing here yet')).toBeVisible()
  })
})

describe('Triage', () => {
  it('opens on the first item and marks it in the drawer', async () => {
    const { href } = await open('/workspaces/acme/triage')
    await expect.poll(href).toBe('/acme/web/triage?item=flaky%3Ahome+%2F+hero')
    await expect
      .element(list('Triage', 'Flaky').getByRole('link', { name: /home \/ hero/ }))
      .toHaveAttribute('aria-current', 'true')
  })

  it('has every kind that waits with its count, also those the first answer has no room for', async () => {
    crowd()
    await open('/acme/web/triage')
    await expect
      .element(list('Triage', 'No baseline').getByRole('link', { name: /pricing/ }))
      .toBeVisible()
    await expect
      .element(list('Triage', 'Failed').getByRole('link', { name: /Build #8 failed|failed/ }))
      .toBeVisible()
    await expect
      .element(drawer('Triage').getByRole('button', { name: 'No baseline 1' }))
      .toBeVisible()
  })

  it('gets the rest of a kind when asked for more', async () => {
    crowd()
    const { calls } = await open('/acme/web/triage')
    const flaky = list('Triage', 'Flaky').getByRole('link')
    await expect.poll(() => flaky.elements().length).toBe(1)
    expect(calls.some((c) => c.search.includes('kind=flaky'))).toBe(false)
    const more = drawer('Triage').getByRole('button', { name: 'Show more' })
    await more.click()
    await expect.poll(() => calls.some((c) => c.search.includes('kind=flaky'))).toBe(true)
    await more.click()
    await expect.poll(() => flaky.elements().length).toBe(2)
    await expect.element(more).not.toBeInTheDocument()
  })

  it('marks the item that J selected in the page, and the address names it', async () => {
    const { href } = await open('/acme/web/triage?item=flaky%3Ahome+%2F+hero')
    await expect.element(list('Triage', 'Flaky').getByRole('link').first()).toBeVisible()
    await expect.poll(() => document.querySelector('[data-panel] [data-row-id]')).not.toBeNull()
    await userEvent.keyboard('j')
    await expect.poll(href).toContain('item=no_baseline')
    await expect.poll(marked).toEqual([expect.stringContaining('pricing')])
    await userEvent.keyboard('k')
    await expect.poll(marked).toEqual([expect.stringContaining('home / hero')])
  })

  it("the page's keys act on the item clicked in the drawer", async () => {
    answers['POST /api/projects/acme/web/triage/dismiss'] = {}
    const { calls, href } = await open('/acme/web/triage?item=flaky%3Ahome+%2F+hero')
    await list('Triage', 'No baseline')
      .getByRole('link', { name: /pricing/ })
      .click()
    await expect.poll(href).toContain('item=no_baseline')
    await expect.poll(marked).toEqual([expect.stringContaining('pricing')])
    await userEvent.keyboard('d')
    await expect
      .poll(() => calls.find((c) => c.path.endsWith('/triage/dismiss'))?.body)
      .toMatchObject({ key: 'pricing' })
  })

  it('asks again after a change made in the page', async () => {
    answers['POST /api/projects/acme/web/triage/dismiss'] = {
      kind: 'flaky',
      key: 'home / hero',
      dismissed: true,
      undo: null,
    }
    const { calls } = await open('/acme/web/triage?item=flaky%3Ahome+%2F+hero')
    await expect.element(list('Triage', 'Flaky')).toBeVisible()
    await expect.poll(() => document.querySelector('[data-panel] [data-row-id]')).not.toBeNull()
    const asked = () => calls.filter((c) => c.path === '/api/workspaces/acme/triage').length
    const before = asked()
    await userEvent.keyboard('d')
    await expect.poll(() => calls.some((c) => c.path.endsWith('/triage/dismiss'))).toBe(true)
    await expect.poll(asked).toBeGreaterThan(before)
  })

  it('loads what is snoozed only when that section opens', async () => {
    const { calls } = await open('/acme/web/triage')
    await expect.element(list('Triage', 'Flaky')).toBeVisible()
    const asked = () => calls.filter((c) => c.search.includes('snoozed=true')).length
    expect(asked()).toBe(0)
    await drawer('Triage')
      .getByRole('button', { name: /^Snoozed/ })
      .click()
    await expect.poll(asked).toBe(1)
  })

  const clear = {
    items: [],
    next: null,
    counts: {
      open: { flaky: 0, no_baseline: 0, failed: 0, total: 0 },
      snoozed: 0,
      projects: [] as { slug: string; name: string; open: number }[],
    },
  }

  it('is clear when nothing waits', async () => {
    answers['GET /api/workspaces/acme/triage'] = clear
    const { href } = await open('/workspaces/acme/triage')
    await expect.poll(() => empty('Triage is clear').elements().length).toBe(1)
    await expect
      .element(page.getByRole('main').getByRole('heading', { name: 'Triage is clear' }))
      .toBeVisible()
    expect(href()).toBe('/workspaces/acme/triage')
  })

  it('goes by what the server says now, not by an older answer', async () => {
    const whole = nextRoutes()['GET /api/workspaces/acme/triage']
    const all = typeof whole === 'function' ? whole() : undefined
    const docs = { ...all, items: all.items.slice(1, 2) }
    const { router, queryClient, href } = await open('/inbox')
    queryClient.setQueryData(['workspace-triage', 'acme', 'open'], all)
    const gate = deferred()
    answers['GET /api/workspaces/acme/triage'] = async () => {
      await gate.promise
      return docs
    }
    router.history.push('/workspaces/acme/triage')
    await expect.element(page.getByRole('heading', { name: 'Triage' }).first()).toBeVisible()
    await new Promise((done) => setTimeout(done, 200))
    expect(href()).toBe('/workspaces/acme/triage')
    gate.resolve()
    await expect.poll(href).toContain('/acme/docs/triage')
  })

  it("doesn't say it is clear from an older answer, nor when it couldn't ask", async () => {
    const { router, queryClient } = await open('/inbox')
    queryClient.setQueryData(['workspace-triage', 'acme', 'open'], clear)
    answers['GET /api/workspaces/acme/triage'] = () => json({ error: 'The server is busy' }, 500)
    router.history.push('/workspaces/acme/triage')
    await expect
      .element(page.getByRole('main').getByRole('button', { name: 'Try again' }))
      .toBeVisible()
    expect(document.body.textContent).not.toContain('Triage is clear')
  })

  it('an empty project points to the next one instead of saying that triage is clear', async () => {
    const queue = answers['GET /api/projects/acme/web/triage']
    const web = typeof queue === 'function' ? queue() : undefined
    answers['GET /api/projects/acme/web/triage'] = { ...web, items: [] }
    answers['GET /api/projects/acme/docs/triage'] = { ...web, items: [] }
    const whole = answers['GET /api/workspaces/acme/triage']
    const all = typeof whole === 'function' ? whole() : undefined
    answers['GET /api/workspaces/acme/triage'] = {
      items: all.items.slice(1, 2),
      next: null,
      counts: {
        ...clear.counts,
        open: { flaky: 1, no_baseline: 0, failed: 0, total: 1 },
        projects: [{ slug: 'docs', name: 'Docs', open: 1 }],
      },
    }
    const { href } = await open('/acme/web/triage')
    await expect.element(page.getByText('1 item waits in Docs.')).toBeVisible()
    await expect.element(page.getByText('Nothing waits in Web App')).toBeVisible()
    expect(document.body.textContent).not.toContain('Triage is clear')
    await page.getByRole('button', { name: 'Go to the next item' }).click()
    await expect.poll(href).toContain('/acme/docs/triage?item=flaky')
  })
})

describe('Insights', () => {
  it('opens a report in the page, and changes the range for both', async () => {
    const { href } = await open('/workspaces/acme/insights')
    const reports = drawer('Insights').getByRole('navigation', { name: 'Reports' })
    await reports.getByRole('link', { name: /Flaky screenshots/ }).click()
    await expect.poll(href).toContain('report=flaky')
    await expect
      .poll(() => document.querySelector('[data-report="flaky"]')?.getBoundingClientRect().top)
      .toBeLessThan(700)
    await drawer('Insights').getByRole('button', { name: '7 days' }).click()
    await expect.poll(href).toContain('range=7')
    expect(href()).toContain('report=flaky')
  })

  it('brings the same report back after the page was scrolled', async () => {
    await open('/workspaces/acme/insights')
    const reports = drawer('Insights').getByRole('navigation', { name: 'Reports' })
    await reports.getByRole('link', { name: /Flaky screenshots/ }).click()
    await expect.poll(flakyCard).toBeLessThan(700)
    document.querySelector('#content')?.scrollTo({ top: 0 })
    const away = flakyCard()
    await reports.getByRole('link', { name: /Flaky screenshots/ }).click()
    await expect.poll(flakyCard).toBeLessThan(away)
  })

  it("doesn't load its figures for a pointer that only passes", async () => {
    const { calls } = await open('/inbox')
    await userEvent.hover(document.querySelector('#content')!)
    await userEvent.keyboard('[[')
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Insights' })
      .hover()
    await expect.element(drawer('Insights')).toBeVisible()
    await new Promise((done) => setTimeout(done, 150))
    expect(calls.some((c) => c.path.endsWith('/insights'))).toBe(false)
  })
})

describe('a workspace that is not theirs', () => {
  it('has no "Try again" in the drawer', async () => {
    for (const path of ['sidebar', 'triage'])
      answers[`GET /api/workspaces/secret/${path}`] = () => json({ error: 'Not found' }, 404)
    await open('/workspaces/secret/triage')
    await expect
      .element(drawer('Triage').getByRole('heading', { name: 'Nothing to show' }))
      .toBeVisible()
    expect(drawer('Triage').getByRole('button', { name: 'Try again' }).elements()).toHaveLength(0)
  })
})

describe('the current row', () => {
  it('comes into view also when the rows arrive after the page', async () => {
    const before = answers['GET /api/workspaces/acme/sidebar']
    const model = typeof before === 'function' ? before() : undefined
    const gate = deferred()
    answers['GET /api/workspaces/acme/sidebar'] = async () => {
      await gate.promise
      return {
        ...model,
        projects: [
          ...Array.from({ length: 60 }, (_, i) => ({
            ...model.projects[1],
            slug: `a${i}`,
            name: `A ${i}`,
          })),
          ...model.projects,
        ],
      }
    }
    await open('/acme/web')
    await expect.element(drawer('Home')).toBeVisible()
    gate.resolve()
    await expect.poll(openRow).not.toBeNull()
    await expect.poll(() => openRow()?.getBoundingClientRect().bottom).toBeLessThanOrEqual(800)
    expect(openRow()?.getBoundingClientRect().top).toBeGreaterThan(0)
  })

  it('stays where it is once the person scrolls by themselves, also when it comes later', async () => {
    const before = answers['GET /api/workspaces/acme/triage']
    const whole = typeof before === 'function' ? before() : before
    const gate = deferred()
    answers['GET /api/workspaces/acme/triage'] = async () => {
      await gate.promise
      return whole
    }
    await open('/acme/web/triage?item=flaky%3Ahome+%2F+hero')
    await expect.element(drawer('Triage')).toBeVisible()
    const jump = vi.spyOn(Element.prototype, 'scrollIntoView')
    await expect.poll(scroller).toBeTruthy()
    // Drawn, but what it listens to is added a moment later.
    await new Promise((done) => setTimeout(done, 100))
    scroller()?.dispatchEvent(new WheelEvent('wheel', { bubbles: true }))
    gate.resolve()
    await expect.poll(marked).toHaveLength(1)
    const inDrawer = jump.mock.contexts.filter(
      (el) => el instanceof Element && el.closest('[data-drawer]'),
    )
    jump.mockRestore()
    expect(inDrawer).toEqual([])
  })
})

describe('Settings', () => {
  it('has the way back and its pages', async () => {
    const { href } = await open('/acme/web')
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('link', { name: 'Settings' })
      .click()
    await expect
      .element(drawer('Settings').getByRole('navigation', { name: 'Settings' }))
      .toBeVisible()
    await drawer('Settings')
      .getByRole('link', { name: /^Back to/ })
      .click()
    await expect.poll(href).toBe('/acme/web')
  })
})

describe('Search', () => {
  it('keeps its field inside the drawer', async () => {
    await open('/acme/web')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect.element(field()).toBeVisible()
    expect(right(field().element())).toBeLessThan(right(drawer('Search').element()))
  })

  it('takes the drawer with the field focused; Escape empties it, then closes it', async () => {
    await open('/acme/web')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect.element(field()).toHaveFocus()
    await userEvent.keyboard('zz{Escape}')
    await expect.element(field()).toHaveValue('')
    await userEvent.keyboard('{Escape}')
    await expect.element(drawer('Home')).toBeVisible()
  })

  it('Escape closes it from a result too', async () => {
    await open('/acme/web')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect.element(field()).toHaveFocus()
    drawer('Search').getByRole('button').first().element().focus()
    await userEvent.keyboard('{Escape}')
    await expect.element(drawer('Home')).toBeVisible()
  })

  it('finds, opens what it found and remembers the words', async () => {
    answers['GET /api/workspaces/acme/search'] = {
      builds: [],
      branches: [],
      projects: [{ slug: 'docs', name: 'Docs' }],
      snapshots: [],
      baselines: [],
      triage: [],
      notifications: [],
      reviews: [],
      views: [],
      people: [],
    }
    const { href } = await open('/acme/web')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await field().fill('doc')
    await drawer('Search').getByRole('link', { name: 'Docs' }).click()
    await expect.poll(href).toBe('/acme/docs')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect
      .element(drawer('Search').getByRole('button', { name: 'doc', exact: true }))
      .toBeVisible()
  })
})
