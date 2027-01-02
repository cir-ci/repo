import { createBrowserHistory, createMemoryHistory } from '@tanstack/react-router'
import { page } from 'vitest/browser'

import { createAppRouter } from '#app/router.tsx'

import { fakeFetch } from './fetch.ts'
import { renderPage } from './render.tsx'

export const DESKTOP: [number, number] = [1280, 800]
export const PHONE: [number, number] = [390, 844]

/** The whole app in the next design at `url`, answered by `routes` ("METHOD /path"). */
export async function openNextApp(
  url: string,
  routes: Record<string, unknown>,
  viewport: [number, number] = DESKTOP,
  /** The browser's own history, for what Back does; put it back with `leaveHistory`. */
  realHistory = false,
) {
  const calls = fakeFetch(routes)
  if (realHistory) window.history.pushState(null, '', url)
  const router = createAppRouter({
    history: realHistory ? createBrowserHistory() : createMemoryHistory({ initialEntries: [url] }),
  })
  const rendered = await renderPage(null, { router, design: 'next', viewport })
  return {
    ...rendered,
    router,
    href: () => router.state.location.href,
    search: () => router.state.location.search,
    /** The bodies sent to `path`, oldest first. */
    sent: (path: string, method = 'POST') =>
      calls.filter((c) => c.method === method && c.path === path).map((c) => c.body),
  }
}

const TEST_PAGE = window.location.href

/** After a test with the browser's own history: the address is the test page's again. */
export const leaveHistory = () => window.history.pushState(null, '', TEST_PAGE)

/** The ID the focus is in: an item's heading in the pane, or its row. */
export const focusedId = () =>
  document.activeElement?.closest<HTMLElement>('[data-row-id]')?.dataset['rowId']

/** The pane beside the drawer: the page with its header and its bar of actions. */
export const pane = () => {
  document.querySelector('[data-panel]')?.setAttribute('data-testid', 'pane')
  return page.getByTestId('pane')
}
export const heading = (name: string | RegExp) => page.getByRole('heading', { level: 1, name })
/** A button or link of the pane, by its words (its key hint may follow them). */
export const paneButton = (name: string) =>
  pane().getByRole('button', { name: new RegExp(`^${name}`) })
export const paneLink = (name: string) => pane().getByRole('link', { name: new RegExp(`^${name}`) })
export const drawerOf = (name: string) =>
  page.getByRole('complementary', { name: `${name} drawer` })
export const sheetOf = (name: string) => page.getByRole('dialog', { name: `${name} drawer` })
/** The rows the drawer marks as the open item. */
export const markedRows = () =>
  [...document.querySelectorAll('[data-drawer] [aria-current="true"]')].map((e) => e.textContent)
