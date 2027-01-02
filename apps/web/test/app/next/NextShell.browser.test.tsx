import { DESIGN_ATTRIBUTE } from '@circi/ui'
import { createMemoryHistory } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { createAppRouter } from '#app/router.tsx'
import { hasAppTabs } from '#lib/document-title.ts'
import { DRAWER_KEY } from '#lib/forget-private.ts'
import { useDrawerStore } from '#lib/stores/drawer-store.ts'
import { fakeFetch } from '#test/support/fetch.ts'
import { expectNoSidewaysScroll } from '#test/support/overflow.ts'
import { renderPage } from '#test/support/render.tsx'

import { nextRoutes } from '../../../visual/next-data.ts'

const WIDE: [number, number] = [1280, 800]
const NARROW: [number, number] = [900, 800]
const PHONE: [number, number] = [390, 844]

let answers: Record<string, unknown>
beforeEach(() => {
  answers = {
    ...nextRoutes(),
    // The Inbox marks the notification it shows as read.
    'POST /api/inbox/n1/read': { id: 'n1', readAt: '2026-11-01T00:00:00.000Z' },
  }
})

async function open(url: string, viewport = WIDE, beforeRender?: () => void) {
  const calls = fakeFetch(answers)
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [url] }) })
  const rendered = await renderPage(null, {
    router,
    design: 'next',
    viewport,
    ...(beforeRender ? { beforeRender } : {}),
  })
  await expect.element(page.getByRole('navigation', { name: 'Main' })).toBeVisible()
  return { ...rendered, router, calls, path: () => router.state.location.pathname }
}

const main = () => page.getByRole('navigation', { name: 'Main' })
const area = (name: string | RegExp) => main().getByRole('link', { name })
const drawer = (name: string) => page.getByRole('complementary', { name: `${name} drawer` })
/** On a phone the drawer is a dialog over the page. */
const sheet = (name: string) => page.getByRole('dialog', { name: `${name} drawer` })
const toggle = () => page.getByRole('button', { name: 'Drawer', exact: true })
const mode = () => document.querySelector('[data-mode]')?.getAttribute('data-mode')
const focused = () => document.activeElement?.textContent
const key = (keys: string) => userEvent.keyboard(keys)

/** Which part of the shell has the keyboard. */
const where = () => {
  const at = document.activeElement
  if (at?.closest('[data-rail]')) return 'rail'
  if (at?.closest('[data-drawer]')) return 'drawer'
  return at?.closest('[data-panel]') ? 'page' : 'elsewhere'
}
/** A tab of the phone's bar. */
const tab = (name: string | RegExp) => main().getByRole('button', { name })

/** The pointer leaves the drawer. */
const leave = () =>
  document
    .querySelector('[data-drawer]')!
    .dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body }))

/** The app with the switch off. */
const plain = async (url: string) => {
  fakeFetch(answers)
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [url] }) })
  await renderPage(null, { router, viewport: WIDE })
}

describe('the rail', () => {
  it('names every area, says where you are and how much is unread', async () => {
    await open('/inbox')
    await expect.element(area('Inbox, 2 unread')).toHaveAttribute('aria-current', 'page')
    await Promise.all(
      ['Home', 'Reviews', 'Triage', 'Insights', 'Settings'].map((name) =>
        expect.element(area(name)).not.toHaveAttribute('aria-current'),
      ),
    )
    await expect
      .element(main().getByRole('button', { name: 'Search' }))
      .toHaveAttribute('aria-pressed', 'false')
    await expect.element(main().getByRole('button', { name: 'Workspace: ACME' })).toBeVisible()
    await expect.element(main().getByRole('button', { name: /^Account menu for/ })).toBeVisible()
  })

  it.each([
    ['Home', '/', 'Home'],
    ['Reviews', '/workspaces/acme/reviews', 'Reviews'],
    ['Triage', '/workspaces/acme/triage', 'Triage'],
    ['Insights', '/workspaces/acme/insights', 'Insights'],
  ])('%s opens its page and its own drawer', async (name, path, title) => {
    const { path: now } = await open('/inbox')
    await area(name).click()
    await expect.poll(now).toBe(path)
    await expect
      .element(drawer(title).getByRole('heading', { level: 2, name: title }))
      .toBeVisible()
  })

  it('goes back and forward with the browser, drawer included', async () => {
    const { router } = await open('/inbox')
    await area('Reviews').click()
    await expect.element(drawer('Reviews')).toBeVisible()
    router.history.back()
    await expect.element(drawer('Inbox')).toBeVisible()
    router.history.forward()
    await expect.element(drawer('Reviews')).toBeVisible()
  })

  it('opens an area with its drawer, also when the last one was closed', async () => {
    await open('/inbox')
    await toggle().click()
    await expect.poll(mode).toBe('closed')
    await area('Reviews').click()
    await expect.element(drawer('Reviews')).toBeVisible()
    await expect.poll(mode).toBe('docked')
  })

  it("the open area's item closes and opens the drawer without leaving the page", async () => {
    const { path } = await open('/inbox')
    await area(/^Inbox/).click()
    await expect.poll(mode).toBe('closed')
    await area(/^Inbox/).click()
    await expect.poll(mode).toBe('docked')
    expect(path()).toBe('/inbox')
  })

  it('has the workspace menu', async () => {
    const { path } = await open('/inbox')
    await main().getByRole('button', { name: 'Workspace: ACME' }).click()
    await expect.element(page.getByRole('menuitem', { name: 'Integrations' })).toBeVisible()
    await page.getByRole('menuitem', { name: 'Members' }).click()
    await expect.poll(path).toBe('/workspaces/acme/settings/members')
  })
})

describe('the keyboard', () => {
  it('walks the rail, then the drawer, then the page', async () => {
    await open('/inbox')
    await expect.element(drawer('Inbox').getByRole('link').first()).toBeVisible()
    // From the top of the page, wherever the test before left the browser's own starting point.
    document.querySelector<HTMLElement>('a[href="#content"]')?.focus()
    const order: string[] = []
    for (let i = 0; i < 26 && order.at(-1) !== 'page'; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one key after another
      await key('{Tab}')
      if (order.at(-1) !== where()) order.push(where())
    }
    expect(order.filter((w) => w !== 'elsewhere')).toEqual(['rail', 'drawer', 'page'])
  })

  it('[ and ⌘\\ close and open the drawer, and say so', async () => {
    await open('/inbox')
    await key('[[')
    await expect.poll(mode).toBe('closed')
    await expect.element(toggle()).toHaveAttribute('aria-expanded', 'false')
    await expect.poll(() => document.body.textContent).toContain('Drawer closed')
    await key('{Meta>}\\{/Meta}')
    await expect.poll(mode).toBe('docked')
    await expect.element(toggle()).toHaveAttribute('aria-expanded', 'true')
  })

  it('a closed drawer is out of the tab order, and focus in it moves to its button', async () => {
    await open('/inbox')
    await expect.element(drawer('Inbox').getByRole('link').first()).toBeVisible()
    document.querySelector<HTMLElement>('[data-drawer] a')?.focus()
    await key('[[')
    await expect.poll(() => document.activeElement?.getAttribute('aria-label')).toBe('Drawer')
    expect(document.querySelector('[data-drawer]')).toHaveProperty('inert', true)
  })

  it('G T opens the triage of the workspace', async () => {
    const { path } = await open('/inbox')
    await key('gt')
    await expect.poll(path).toBe('/workspaces/acme/triage')
  })

  it('starts in the page after a rail link opened it', async () => {
    const { path } = await open('/inbox')
    area('Insights').element().focus()
    await key('{Enter}')
    await expect.poll(path).toBe('/workspaces/acme/insights')
    await expect.poll(() => document.activeElement?.id).toBe('content')
  })

  it('G R opens the page with its drawer, also when it was closed', async () => {
    const { path } = await open('/inbox')
    await key('[[')
    await expect.poll(mode).toBe('closed')
    await key('gr')
    await expect.poll(path).toBe('/workspaces/acme/reviews')
    await expect.poll(mode).toBe('docked')
  })

  it('resizes the drawer with the arrows, within its limits', async () => {
    await open('/inbox')
    const handle = page.getByRole('separator', { name: 'Resize the drawer' })
    await expect.element(handle).toHaveAttribute('aria-valuenow', '272')
    handle.element().focus()
    await key('{ArrowRight}')
    await expect.element(handle).toHaveAttribute('aria-valuenow', '288')
    await key('{End}')
    await expect.element(handle).toHaveAttribute('aria-valuenow', '400')
    expect(document.querySelector('[data-drawer]')?.getBoundingClientRect().width).toBe(400)
  })
})

describe('what each person set', () => {
  it('is kept in the browser, apart for each of them', async () => {
    await open('/inbox', WIDE, () => {
      const store = useDrawerStore.getState()
      store.setUser('someone-else')
      store.setWidth(390)
    })
    await expect
      .element(page.getByRole('separator', { name: 'Resize the drawer' }))
      .toHaveAttribute('aria-valuenow', '272')
    await key('[[')
    await expect.poll(mode).toBe('closed')
    const kept = JSON.parse(localStorage.getItem(DRAWER_KEY) ?? '{}')
    expect(kept.state.people['someone-else']).toMatchObject({ width: 390, open: true })
    expect(Object.values(kept.state.people)).toContainEqual(
      expect.objectContaining({ width: 272, open: false }),
    )
  })

  it('folds sections and projects, and remembers which', async () => {
    await open('/acme/web')
    const home = drawer('Home')
    await expect.element(home.getByRole('link', { name: 'Baselines' })).toBeVisible()
    await home.getByRole('button', { name: 'Web App pages' }).click()
    await expect.element(home.getByRole('link', { name: 'Baselines' })).not.toBeInTheDocument()
    await home.getByRole('button', { name: 'Workspace' }).click()
    await expect.element(home.getByRole('link', { name: 'Members' })).not.toBeInTheDocument()
    const prefs = Object.values(useDrawerStore.getState().people)[0]
    expect(prefs).toMatchObject({
      sections: { workspace: false },
      projects: { 'acme/web': false },
    })
  })
})

describe('a build', () => {
  it('starts without the drawer, and leaving it brings the drawer back', async () => {
    const { router } = await open('/acme/web')
    await expect.poll(mode).toBe('docked')
    router.history.push('/acme/web/builds/7')
    await expect.poll(mode).toBe('closed')
    await toggle().click()
    await expect.poll(mode).toBe('docked')
    router.history.push('/acme/web')
    await expect.poll(mode).toBe('docked')
    router.history.push('/acme/web/builds/7')
    await expect.poll(mode).toBe('closed')
  })
})

describe('peek', () => {
  it('shows a closed drawer while the pointer rests on the rail, and Escape closes it', async () => {
    await open('/inbox')
    await key('[[')
    await expect.poll(mode).toBe('closed')
    await area('Reviews').hover()
    await expect.poll(mode).toBe('peek')
    await expect.element(drawer('Reviews')).toBeVisible()
    await key('{Escape}')
    await expect.poll(mode).toBe('closed')
  })

  it('goes when the pointer does', async () => {
    await open('/inbox')
    // Wherever the last test left the pointer, it comes to the rail from the page.
    await userEvent.hover(document.querySelector('#content')!)
    await key('[[')
    await area('Reviews').hover()
    await expect.poll(mode).toBe('peek')
    await userEvent.hover(document.querySelector('#content')!)
    await expect.poll(mode).toBe('closed')
  })
})

describe('a menu opened from a peek', () => {
  it('keeps the drawer until the pointer comes back and goes again', async () => {
    await open('/inbox')
    await userEvent.hover(document.querySelector('#content')!)
    await key('[[')
    await area('Home').hover()
    await expect.poll(mode).toBe('peek')
    await drawer('Home').getByRole('link', { name: /^Docs/ }).first().click({ button: 'right' })
    await expect.element(page.getByRole('menu')).toBeVisible()
    leave()
    await new Promise((done) => setTimeout(done, 500))
    expect(mode()).toBe('peek')
    await key('{Escape}')
    await expect.element(page.getByRole('menu')).not.toBeInTheDocument()
    leave()
    await expect.poll(mode).toBe('closed')
  })
})

describe('what the switch decides', () => {
  it("the workspace's triage has no page with the switch off", async () => {
    await plain('/workspaces/acme/triage')
    await expect.element(page.getByRole('heading', { name: /doesn't exist/ })).toBeVisible()
    expect(document.querySelector('[data-rail]')).toBeNull()
  })

  it("never draws today's sidebar while the shell loads", async () => {
    const seen: string[] = []
    const watch = new MutationObserver(() => {
      if (document.querySelector('[data-rail]')) return
      const nav = document.querySelector('nav, aside')
      if (nav) seen.push(nav.outerHTML.slice(0, 80))
    })
    watch.observe(document.body, { childList: true, subtree: true })
    await open('/inbox')
    watch.disconnect()
    expect(seen).toEqual([])
  })

  it("leaves the workspace out of a page's path", async () => {
    await open('/acme/web/baselines')
    const trail = page.getByRole('navigation', { name: 'Breadcrumb' })
    await expect.element(trail.getByRole('link', { name: 'Web App' })).toBeVisible()
    expect(trail.element().textContent).not.toMatch(/acme/i)
  })

  it('has no tabs of its own in the installed app', () => {
    sessionStorage.setItem('circi-installed-window', '1')
    const real = window.matchMedia.bind(window)
    vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
      // A query that matches, in place of the one only the installed app does.
      real(query.includes('display-mode: standalone') ? 'all' : query),
    )
    expect(hasAppTabs()).toBe(true)
    document.documentElement.setAttribute(DESIGN_ATTRIBUTE, 'next')
    expect(hasAppTabs()).toBe(false)
    document.documentElement.removeAttribute(DESIGN_ATTRIBUTE)
  })
})

describe('without a workspace', () => {
  beforeEach(() => {
    const caps = answers['GET /api/capabilities']
    const model = typeof caps === 'function' ? caps() : undefined
    answers['GET /api/capabilities'] = {
      ...model,
      manageableWorkspaces: [],
      lastWorkspace: null,
    }
    answers['GET /api/projects'] = { projects: [] }
  })

  it('the rail has only what has a page', async () => {
    await open('/inbox')
    await expect.element(area('Triage')).not.toBeInTheDocument()
    await expect.element(area('Reviews')).not.toBeInTheDocument()
    await expect.element(area('Insights')).not.toBeInTheDocument()
    await expect.element(area('Settings')).toBeVisible()
  })

  it("so has a phone's bar and its More menu", async () => {
    await open('/inbox', PHONE)
    await expect.element(tab('Triage')).not.toBeInTheDocument()
    await tab('More').click()
    await expect.element(page.getByRole('menuitem', { name: 'Settings' })).toBeVisible()
    await expect.element(page.getByRole('menuitem', { name: 'Insights' })).not.toBeInTheDocument()
  })
})

describe('odd sizes', () => {
  it("keeps the drawer's button small beside a build's full header", async () => {
    await open('/acme/web/builds/7', [800, 900])
    // The state, its menu and the facts are what squeeze the button: they come with the build.
    await expect.element(page.getByRole('button', { name: 'More actions' }).first()).toBeVisible()
    expect(toggle().element().getBoundingClientRect().width).toBeLessThan(40)
    expect(toggle().element().getBoundingClientRect().width).toBeGreaterThan(20)
  })

  it('has the account in sight in a short window', async () => {
    await open('/inbox', [1100, 420])
    const account = main().getByRole('button', { name: /^Account menu for/ })
    expect(account.element().getBoundingClientRect().bottom).toBeLessThanOrEqual(420)
  })
})

describe('a narrow window', () => {
  it('opens the drawer over the page, with focus on its title and back on its button', async () => {
    await open('/inbox', NARROW)
    await expect.poll(mode).toBe('closed')
    await toggle().click()
    await expect.poll(mode).toBe('over')
    await expect.poll(focused).toBe('Inbox')
    await key('{Escape}')
    await expect.poll(mode).toBe('closed')
    await expect.poll(() => document.activeElement?.getAttribute('aria-label')).toBe('Drawer')
  })

  it('a press outside only closes it', async () => {
    const { path } = await open('/acme/web', NARROW)
    await toggle().click()
    await expect.poll(mode).toBe('over')
    // Where the page's Display button is: the page is out of reach, so the press lands on the shell.
    const at = [...document.querySelectorAll('button')]
      .find((b) => b.textContent === 'Display')!
      .getBoundingClientRect()
    await page
      .elementLocator(document.querySelector('[data-mode]')!)
      .click({ position: { x: at.x + 8, y: at.y + 8 } })
    await expect.poll(mode).toBe('closed')
    await expect.element(page.getByRole('dialog')).not.toBeInTheDocument()
    expect(path()).toBe('/acme/web')
  })

  it('leaves nothing to tab to under it', async () => {
    await open('/inbox', NARROW)
    await toggle().click()
    await expect.poll(focused).toBe('Inbox')
    for (let i = 0; i < 40; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one key after the other
      await userEvent.tab()
      expect(where()).not.toBe('page')
    }
    await key('{Escape}')
    await expect.poll(mode).toBe('closed')
    expect(where()).toBe('page')
  })

  it('a link in it opens its page and closes it', async () => {
    const { path } = await open('/acme/web', NARROW)
    await toggle().click()
    await drawer('Home').getByRole('link', { name: 'Baselines' }).click()
    await expect.poll(path).toBe('/acme/web/baselines')
    await expect.poll(mode).toBe('closed')
  })
})

describe('a phone', () => {
  it('opens an area as a sheet over the page, and the same tab closes it', async () => {
    await open('/acme/web', PHONE)
    await tab('Reviews').click()
    await expect.poll(mode).toBe('sheet')
    await expect.poll(focused).toBe('Reviews')
    await expect.element(tab('Reviews')).toHaveAttribute('aria-expanded', 'true')
    expect(document.querySelector('[data-panel]')).toHaveProperty('inert', true)
    await tab('Reviews').click()
    await expect.poll(mode).toBe('closed')
    await expect.poll(() => document.activeElement?.getAttribute('data-area')).toBe('reviews')
  })

  it.each(['Close', 'Escape'])('%s closes the sheet', async (how) => {
    await open('/acme/web', PHONE)
    await tab(/^Inbox, 2 unread/).click()
    await expect.poll(mode).toBe('sheet')
    if (how === 'Close') await page.getByRole('button', { name: 'Close' }).click()
    else await key('{Escape}')
    await expect.poll(mode).toBe('closed')
  })

  it('a link in the sheet opens its page', async () => {
    const { router } = await open('/acme/web', PHONE)
    await tab('Reviews').click()
    await sheet('Reviews')
      .getByRole('link', { name: /New header with search/ })
      .click()
    await expect
      .poll(() => router.state.location.href)
      .toBe('/workspaces/acme/reviews?tab=for-you&review=r5')
    await expect.poll(mode).toBe('closed')
  })

  it.each(['/inbox', '/acme/web'])(
    'a notification tapped in the sheet over %s opens in the page, and only it is read at once',
    async (from) => {
      answers['POST /api/inbox/n3/read'] = { id: 'n3', readAt: '2026-11-01T00:00:00.000Z' }
      const { calls, router } = await open(from, PHONE)
      await tab(/^Inbox/).click()
      await sheet('Inbox')
        .getByRole('link', { name: /Is the wider button/ })
        .click()
      await expect.poll(() => router.state.location.href).toMatch(/^\/inbox\?.*item=n3$/)
      await expect
        .poll(() => document.querySelector('[data-panel] article')?.textContent)
        .toContain('Is the wider button')
      await expect
        .poll(() => calls.some((c) => c.path === '/api/inbox/n3/read' && c.method === 'POST'))
        .toBe(true)
      await expect.element(sheet('Inbox')).not.toBeInTheDocument()
      // The keyboard goes to the page that opened, not to the closed sheet's tab.
      await expect.poll(() => document.activeElement?.closest('[data-panel]') !== null).toBe(true)
    },
  )

  it('an item tapped in the Triage sheet opens in the page', async () => {
    const { router } = await open('/acme/web', PHONE)
    await tab(/^Triage/).click()
    await sheet('Triage')
      .getByRole('link', { name: /pricing/ })
      .click()
    await expect
      .poll(() => router.state.location.search)
      .toMatchObject({
        item: 'web/no_baseline:pricing',
      })
    await expect.element(page.getByRole('heading', { level: 1, name: /pricing/ })).toBeVisible()
    await expect.element(sheet('Triage')).not.toBeInTheDocument()
  })

  it.each([
    ['Insights', '/workspaces/acme/insights'],
    ['Settings', '/workspaces/acme/settings'],
  ])('More opens %s with its sheet', async (name, path) => {
    const { path: now } = await open('/acme/web', PHONE)
    await tab('More').click()
    await page.getByRole('menuitem', { name }).click()
    await expect.poll(now).toContain(path)
    await expect.element(sheet(name).getByRole('heading', { level: 2, name })).toBeVisible()
  })

  it.each([320, 390, 760])('fits at %ipx with touch-size rows', async (width) => {
    await open('/acme/web', [width, 800])
    await tab('Home').click()
    await expect.element(sheet('Home').getByRole('link', { name: 'Baselines' })).toBeVisible()
    expectNoSidewaysScroll()
    for (const link of document.querySelectorAll('[data-drawer] a'))
      expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
  })
})
