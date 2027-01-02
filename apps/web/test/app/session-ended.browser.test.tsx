import { CirciTheme } from '@circi/ui'
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'

// The real client, over a faked network: how it re-checks the session is half of what is tested.
vi.mock('#lib/auth-client.ts', (importOriginal) => importOriginal())

import { createQueryClient } from '#app/providers.tsx'
import { Shell } from '#app/Shell.tsx'
import { authClient } from '#lib/auth-client.ts'
import { getJson } from '#lib/http.ts'
import { PageHeading } from '#lib/PageHeading.tsx'
import { purgePersisted } from '#lib/query-persist.ts'
import { readSessionHint, writeSessionHint } from '#lib/session-hint.ts'
import { ADA } from '#test/support/auth-client.ts'
import { type FakeRequest, fakeFetch, json, pending } from '#test/support/fetch.ts'

/** What the server answers about the session: a status, or a person signed in. */
let server: { signedIn: boolean; failing?: number }
let calls: FakeRequest[]

/** Where the server stops answering: a loop would otherwise never let the test fail. */
const TOO_MANY = 150

/**
 * As from a real server, a refusal comes before the session check's answer, which reads the
 * database: in that order each refusal started the next check, and the check the next requests.
 */
const after = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const api = (body: unknown) => async () => {
  await after(2)
  return calls.length > TOO_MANY
    ? pending()
    : server.failing
      ? json({ error: 'Not now' }, server.failing)
      : server.signedIn
        ? json(body)
        : json({ error: 'Sign in to continue' }, 401)
}

beforeEach(() => {
  calls = fakeFetch(
    {
      'GET /api/auth/get-session': async () => {
        await after(20)
        return server.failing
          ? json({}, server.failing)
          : json(server.signedIn ? { user: ADA, session: { id: 's1', token: 't' } } : null)
      },
      'GET /api/setup': { needed: false },
      'GET /api/auth-methods': { password: true, email: false, sso: [] },
      'GET /api/capabilities': api({
        canCreateWorkspace: false,
        instanceAdmin: false,
        manageableWorkspaces: [],
        refusingWorkspaces: [],
      }),
    },
    () => api([])(),
  )
})

afterEach(async () => {
  await purgePersisted()
})

function InboxPage() {
  useQuery({ queryKey: ['inbox', 'for-you'], queryFn: () => getJson('/api/inbox') })
  return <PageHeading title="Inbox page" />
}

/** Opens /inbox as a page load does for someone who was here before. */
async function openInbox() {
  // The client is one per page, so one for all these tests: as new, with no answer yet. (The signal
  // makes it forget that it asked a moment ago.)
  authClient.$store.notify('$sessionSignal')
  const { session } = authClient.$store.atoms
  session?.set({ ...session.get(), data: null, error: null, isPending: true, isRefetching: false })
  writeSessionHint(ADA)
  const root = createRootRoute({ component: Shell })
  const inbox = createRoute({ getParentRoute: () => root, path: 'inbox', component: InboxPage })
  const router = createRouter({
    routeTree: root.addChildren([inbox]),
    history: createMemoryHistory({ initialEntries: ['/inbox'] }),
  })
  await render(
    <CirciTheme>
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </CirciTheme>,
  )
  return router
}

const signInHeading = () => page.getByRole('heading', { name: 'Sign in to CirCI' })
const inboxHeading = () => page.getByRole('heading', { name: 'Inbox page' })
/** Long enough for a loop to show: it went round hundreds of times a second. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 1000))

describe('a session that ended before the page was opened', () => {
  it('leads to sign-in with a handful of requests, and stops there', async () => {
    server = { signedIn: false }
    await openInbox()
    await expect.element(signInHeading()).toBeVisible()
    await settle()
    await expect.element(signInHeading()).toBeVisible()
    expect(calls.filter((c) => c.path === '/api/inbox').length).toBeLessThanOrEqual(1)
    expect(calls.filter((c) => c.path === '/api/auth/get-session').length).toBeLessThanOrEqual(4)
    expect(calls.length).toBeLessThanOrEqual(20)
  })

  it('goes back to the same page after signing in, and a further check keeps what was typed', async () => {
    server = { signedIn: false }
    const router = await openInbox()
    await expect.element(signInHeading()).toBeVisible()
    await settle()
    await page.getByLabelText('Email').fill('ada@example.test')
    const checks = calls.length
    authClient.$store.notify('$sessionSignal')
    await vi.waitFor(() => expect(calls.length).toBeGreaterThan(checks))
    await expect.element(page.getByLabelText('Email')).toHaveValue('ada@example.test')

    server = { signedIn: true }
    authClient.$store.notify('$sessionSignal')
    await expect.element(inboxHeading()).toBeVisible()
    expect(router.state.location.pathname).toBe('/inbox')
  })
})

describe('a server that is briefly unwell', () => {
  it.each([500, 503, 429])('answering %i signs nobody out', async (failing) => {
    server = { signedIn: true, failing }
    await openInbox()
    await vi.waitFor(() => expect(calls.some((c) => c.path === '/api/auth/get-session')).toBe(true))
    await settle()
    await expect.element(inboxHeading()).toBeVisible()
    expect(signInHeading().elements()).toHaveLength(0)
    expect(readSessionHint()).toEqual(ADA)
    expect(calls.length).toBeLessThanOrEqual(40)
  })
})
