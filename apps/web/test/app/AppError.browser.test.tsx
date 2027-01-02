import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from '@tanstack/react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'

import { AppError } from '#app/AppError.tsx'
import { renderPage } from '#test/support/render.tsx'

function broken() {
  const rootRoute = createRootRoute()
  const index = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: () => {
      throw new Error('left is undefined')
    },
  })
  return createRouter({
    routeTree: rootRoute.addChildren([index]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
    defaultErrorComponent: AppError,
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('a page that breaks', () => {
  it('says so in the next design, with what broke and Reload', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await renderPage(null, { router: broken(), design: 'next' })
    await expect
      .element(page.getByRole('heading', { name: 'This page stopped working' }))
      .toBeVisible()
    await expect
      .element(page.getByRole('alert'))
      .toHaveTextContent(
        "If reloading doesn't help, tell whoever runs this server: left is undefined",
      )
    await expect.element(page.getByRole('button', { name: 'Reload' })).toBeVisible()
  })

  it('says that the browser is offline when it is', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await renderPage(null, { router: broken(), design: 'next' })
    await expect.element(page.getByRole('heading', { name: "You're offline" })).toBeVisible()
  })

  it("is the router's own message without the switch", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await renderPage(null, { router: broken() })
    await expect.element(page.getByText('Something went wrong!')).toBeVisible()
    expect(page.getByRole('button', { name: 'Reload' }).query()).toBeNull()
  })
})
