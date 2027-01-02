import type { Triage } from '@circi/api'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { type FakeRequest, json } from '#test/support/fetch.ts'
import {
  drawerOf,
  heading,
  leaveHistory,
  openNextApp,
  pane,
  paneButton,
  PHONE,
  sheetOf,
} from '#test/support/next-app.tsx'
import { expectNoSidewaysScroll } from '#test/support/overflow.ts'
import { expectOnePrimaryPerArea } from '#test/support/primary-buttons.ts'

import { triageItem } from '../../../visual/data.ts'
import { nextRoutes, triageAnswer } from '../../../visual/next-data.ts'

const TRIAGE = '/workspaces/acme/triage'
const HERO = `${TRIAGE}?item=web/flaky:home+%2F+hero`
const LIST = 'GET /api/workspaces/acme/triage'
const UNDO = { id: 'u1', expiresAt: '2099-01-01T00:00:00.000Z' }

let routes: Record<string, unknown>
beforeEach(() => {
  routes = nextRoutes()
})
const open = (url = HERO, size?: [number, number]) => openNextApp(url, routes, size)
const key = (keys: string) => userEvent.keyboard(keys)

describe('the item in the pane', () => {
  it('a flaky one has its last commits; the arrows choose one', async () => {
    await open()
    await expect.element(heading('home / hero')).toBeVisible()
    const commits = pane().getByRole('group', { name: 'Commits' })
    await expect.element(commits.getByRole('button', { name: /^Build #10/ })).toBeVisible()
    commits
      .getByRole('button', { name: /^Build #10/ })
      .element()
      .focus()
    await key('{ArrowLeft}')
    await expect
      .element(commits.getByRole('button', { name: /^Build #9/ }))
      .toHaveAttribute('aria-pressed', 'true')
    expectOnePrimaryPerArea()
  })

  it('one without a baseline says why it waits', async () => {
    await open(`${TRIAGE}?item=web/no_baseline:pricing`)
    await expect.element(pane().getByText(/every upload shows it as new/)).toBeVisible()
  })

  it('a failed build says which shard is missing, and offers no comparison that cannot run', async () => {
    await open(`${TRIAGE}?item=web/failed:build:8`)
    await expect.element(pane().getByText('Fix it')).toBeVisible()
    await expect
      .element(
        pane()
          .getByText(/shard 2/)
          .first(),
      )
      .toBeVisible()
    await expect.element(paneButton('Re-run comparison')).not.toBeInTheDocument()
  })

  it('a linked item that is not in the list that came is looked up in its project', async () => {
    routes['GET /api/workspaces/acme/triage'] = {
      items: [triageItem('pricing', { kind: 'no_baseline' })],
      next: 'rest',
      counts: {
        open: { flaky: 1, no_baseline: 1, failed: 0, total: 2 },
        snoozed: 0,
        projects: [{ slug: 'web', name: 'Web App', open: 2 }],
      },
    }
    await open()
    await expect.element(heading('home / hero')).toBeVisible()
  })

  it('says so when it is no longer there', async () => {
    await open(`${TRIAGE}?item=web/flaky:nope`)
    await expect.element(pane().getByText('That item is no longer in Triage')).toBeVisible()
  })
})

describe('its actions', () => {
  it("go to the item's own project, show the next at once, and can be undone", async () => {
    routes['POST /api/projects/acme/docs/triage/dismiss'] = () => {
      const list = triageAnswer()
      routes[LIST] = { ...list, items: list.items.filter((i) => i.key !== 'home / carousel') }
      return { undo: UNDO }
    }
    routes['POST /api/projects/acme/docs/undo/u1'] = { undone: true }
    const { sent } = await open(`${TRIAGE}?item=docs/flaky:home+%2F+carousel`)
    await expect.element(heading('home / carousel')).toBeVisible()
    await key('d')
    await expect.element(heading('home / carousel')).not.toBeInTheDocument()
    await expect.element(heading('pricing')).toBeVisible()
    await expect
      .poll(() => sent('/api/projects/acme/docs/triage/dismiss'))
      .toEqual([expect.objectContaining({ key: 'home / carousel' })])
    await expect.element(pane().getByText('1 handled')).toBeVisible()
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect.poll(() => sent('/api/projects/acme/docs/undo/u1')).toHaveLength(1)
  })

  it("brings it back and says so when it couldn't be saved", async () => {
    routes['POST /api/projects/acme/web/triage/dismiss'] = () =>
      json({ error: 'The server is busy' }, 500)
    await open()
    await expect.element(heading('home / hero')).toBeVisible()
    await paneButton('Dismiss').click()
    await expect
      .element(page.getByRole('dialog', { name: /Couldn't update the item/ }))
      .toBeVisible()
    await expect
      .element(drawerOf('Triage').getByRole('link', { name: /home \/ hero/ }))
      .toBeVisible()
    await expect.element(pane().getByText('1 handled')).not.toBeInTheDocument()
  })

  it('M takes it off them, at once', async () => {
    routes['POST /api/projects/acme/web/triage/assign'] = { undo: UNDO }
    const { sent } = await open()
    await expect.element(paneButton('Unassign me')).toBeVisible()
    await key('m')
    await expect.element(paneButton('Assign to me')).toBeVisible()
    await expect
      .poll(() => sent('/api/projects/acme/web/triage/assign'))
      .toEqual([expect.objectContaining({ assigneeId: null })])
  })

  it("a row's menu acts on that row", async () => {
    routes['POST /api/projects/acme/web/triage/dismiss'] = { undo: UNDO }
    const { sent } = await open()
    await expect.element(heading('home / hero')).toBeVisible()
    await drawerOf('Triage')
      .getByRole('link', { name: /pricing/ })
      .click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Dismiss' }).click()
    await expect
      .poll(() => sent('/api/projects/acme/web/triage/dismiss'))
      .toEqual([expect.objectContaining({ key: 'pricing' })])
    await expect.element(heading('home / hero')).toBeVisible()
  })
})

describe('one project', () => {
  it('has only its own items, at its own address', async () => {
    const { href } = await open('/acme/docs/triage')
    await expect.element(heading('home / carousel')).toBeVisible()
    await expect.poll(href).toContain('/acme/docs/triage?item=flaky')
    await expect
      .element(drawerOf('Triage').getByRole('link', { name: /pricing/ }))
      .not.toBeInTheDocument()
  })
})

describe('on a phone', () => {
  it('opens on its list, once', async () => {
    await open(TRIAGE, PHONE)
    const row = sheetOf('Triage').getByRole('link', { name: /pricing/ })
    await expect.element(row).toBeVisible()
    await key('{Escape}')
    await expect.element(sheetOf('Triage')).not.toBeInTheDocument()
    await expect.element(pane().getByText('Choose an item')).toBeVisible()
    await paneButton('Open the list').click()
    await row.click()
    await expect.element(heading('pricing')).toBeVisible()
  })

  it('a link to an item opens the item', async () => {
    await open(HERO, PHONE)
    await expect.element(heading('home / hero')).toBeVisible()
    await expect.element(sheetOf('Triage')).not.toBeInTheDocument()
  })

  it.each([320, 390, 760])('fits at %ipx', async (width) => {
    await open(HERO, [width, 800])
    await expect.element(heading('home / hero')).toBeVisible()
    expectNoSidewaysScroll()
  })
})

/** A workspace's queue as a server keeps it, `size` items at a time. */
const serve = (items: () => Triage.Item[], size = 100) => {
  routes[LIST] = (call: FakeRequest): Triage.WorkspaceList => {
    const asked = new URLSearchParams(call.search)
    const kind = asked.get('kind')
    const all = items()
    const of = (k: Triage.Item['kind']) => all.filter((i) => i.kind === k).length
    const from = Number(asked.get('cursor') ?? 0)
    const list = all.filter((i) => !kind || i.kind === kind)
    return {
      items: list.slice(from, from + size),
      next: from + size < list.length ? String(from + size) : null,
      counts: {
        open: {
          flaky: of('flaky'),
          no_baseline: of('no_baseline'),
          failed: of('failed'),
          total: all.length,
        },
        snoozed: 0,
        projects: [{ slug: 'web', name: 'Web App', open: all.length }],
      },
    }
  }
}
const titled = () => document.querySelector('h1')?.textContent

describe('a key acts on the item it was pressed for', () => {
  it('not on the neighbor of one that a live update took away', async () => {
    let items = ['one', 'two', 'three'].map((n) => triageItem(n, {}))
    serve(() => items)
    const { queryClient, sent } = await open(`${TRIAGE}?item=web/flaky:one`)
    await expect.element(heading('one')).toBeVisible()
    items = items.slice(1)
    await queryClient.invalidateQueries()
    await expect.element(heading('two')).toBeVisible()
    await key('d')
    await expect.element(page.getByText(/handled by someone else/)).toBeVisible()
    expect(sent('/api/projects/acme/web/triage/dismiss')).toEqual([])
  })

  it('and only in its own project: the same name in another stays', async () => {
    const docs = { ...triageItem('home', {}).project, slug: 'docs', name: 'Docs' }
    const items = [triageItem('home', {}), triageItem('home', { project: docs })]
    serve(() => items)
    // Never answered: what shows is what the press did.
    routes['POST /api/projects/acme/docs/triage/dismiss'] = () => new Promise(() => {})
    await open(`${TRIAGE}?item=docs/flaky:home`)
    await expect.element(heading('home')).toBeVisible()
    const rows = drawerOf('Triage').getByRole('link', { name: /home/ })
    await expect.poll(() => rows.elements().length).toBe(2)
    await expect
      .element(drawerOf('Triage').getByRole('button', { name: /^Flaky.* 2$/ }))
      .toBeVisible()
    await key('d')
    await expect.poll(() => rows.elements().length).toBe(1)
    await expect
      .element(drawerOf('Triage').getByRole('button', { name: /^Flaky.* 1$/ }))
      .toBeVisible()
  })
})

it('J goes on past the first hundred', async () => {
  const items = Array.from({ length: 130 }, (_, i) => triageItem(`shot ${i + 1}`, {}))
  serve(() => items)
  await open(`${TRIAGE}?item=web/flaky:shot+85`)
  await expect.element(heading('shot 85')).toBeVisible()
  await expect
    .element(drawerOf('Triage').getByRole('link', { name: /shot 130/ }))
    .toBeInTheDocument()
  await key('j'.repeat(20))
  await expect.poll(titled).toBe('shot 105')
})

/** With one more commit of the flaky screenshot. */
const withCommit = (i: Triage.Item): Triage.Item => {
  const last = i.history.at(-1)
  return i.key === 'home / hero' && last
    ? { ...i, history: [...i.history, { ...last, number: 11 }] }
    : i
}

it('a chosen commit stays chosen when a new one arrives', async () => {
  const { queryClient } = await open()
  await expect.element(heading('home / hero')).toBeVisible()
  const commits = pane().getByRole('group', { name: 'Commits' })
  await commits.getByRole('button', { name: /^Build #5/ }).click()
  const list = triageAnswer()
  routes[LIST] = { ...list, items: list.items.map(withCommit) }
  await queryClient.invalidateQueries()
  await expect.element(commits.getByRole('button', { name: /^Build #11/ })).toBeVisible()
  await expect
    .element(commits.getByRole('button', { name: /^Build #5/ }))
    .toHaveAttribute('aria-pressed', 'true')
})

it("doesn't call an item solved when looking it up failed", async () => {
  const docs = '/api/projects/acme/docs/triage'
  const answer = routes[`GET ${docs}`] ?? routes[docs]
  routes[`GET ${docs}`] = () => json({ error: 'The server is busy' }, 500)
  await open(`${TRIAGE}?item=docs/flaky:somewhere`)
  await expect.element(pane().getByText("The item couldn't be loaded")).toBeVisible()
  await expect.element(pane().getByText(/no longer in Triage/)).not.toBeInTheDocument()
  routes[`GET ${docs}`] = answer
  await paneButton('Try again').click()
  await expect.element(pane().getByText(/no longer in Triage/)).toBeVisible()
})

it("counts what the drawer's menu dealt with, until it is undone", async () => {
  const all = ['one', 'two', 'three'].map((n) => triageItem(n, {}))
  let items = all
  serve(() => items)
  routes['POST /api/projects/acme/web/triage/dismiss'] = () => {
    items = all.filter((i) => i.key !== 'two')
    return { undo: UNDO }
  }
  routes['POST /api/projects/acme/web/undo/u1'] = () => {
    items = all
    return { undone: true }
  }
  await open(`${TRIAGE}?item=web/flaky:one`)
  await expect.element(heading('one')).toBeVisible()
  await drawerOf('Triage').getByRole('link', { name: /two/ }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Dismiss' }).click()
  await expect.element(pane().getByText('1 handled')).toBeVisible()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.element(pane().getByText('1 handled')).not.toBeInTheDocument()
})

describe("a phone's own history", () => {
  afterEach(leaveHistory)

  it('Back from an item goes to the choice', async () => {
    await openNextApp(TRIAGE, routes, PHONE, true)
    await sheetOf('Triage')
      .getByRole('link', { name: /pricing/ })
      .click()
    await expect.element(heading('pricing')).toBeVisible()
    await expect.poll(() => window.location.search).toContain('item=')
    window.history.back()
    await expect.element(pane().getByText('Choose an item')).toBeVisible()
    await new Promise((done) => setTimeout(done, 400))
    expect(window.location.search).not.toContain('item=')
  })
})

it.each([429, 404, 500])("doesn't ask again by itself when the rest answers %i", async (status) => {
  const items = Array.from({ length: 130 }, (_, i) => triageItem(`shot ${i + 1}`, {}))
  serve(() => items)
  const all = routes[LIST]
  let broken = true
  const asked: number[] = []
  routes[LIST] = (call: FakeRequest) => {
    const rest = call.search.includes('kind=')
    if (rest) asked.push(status)
    return rest && broken
      ? json({ error: 'Not now' }, status)
      : typeof all === 'function'
        ? all(call)
        : all
  }
  await open(`${TRIAGE}?item=web/flaky:shot+85`)
  const failed = drawerOf('Triage').getByText(/The rest couldn't be loaded/)
  await expect.element(failed).toBeVisible()
  const before = asked.length
  await key('jjj')
  await expect.poll(titled).toBe('shot 88')
  await new Promise((done) => setTimeout(done, 1500))
  expect(asked.length).toBe(before)
  expect(before).toBeLessThanOrEqual(2)
  broken = false
  await drawerOf('Triage').getByRole('button', { name: 'Try again' }).click()
  await expect
    .element(drawerOf('Triage').getByRole('link', { name: /shot 130/ }))
    .toBeInTheDocument()
})
