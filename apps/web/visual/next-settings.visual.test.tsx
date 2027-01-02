import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { mockAuthClient, setSignedInUser } from '#test/support/auth-client.ts'
import { fixedClock } from '#test/support/clock.ts'
import { json, pending } from '#test/support/fetch.ts'

import { DEVICES, MODES, openNext } from './open-next.tsx'
import {
  accounts,
  baselineRoutes,
  capabilities,
  integrationRoutes,
  integrations,
  manyPeople,
  manyProjects,
  memberRoutes,
  organization,
  projectSettings,
  sessions,
  settingsRoutes,
  signedOut,
  storage,
  webhooks,
} from './settings-data.ts'

/** Every settings, sign-in and setup page of the next design, on a desktop, a tablet and a phone, in both color schemes. */
interface Scene {
  url: string
  shows: string
  /** Answers in place of `settingsRoutes()`'s. */
  routes?: () => Record<string, unknown>
  /** Nobody is signed in. */
  signedOut?: boolean
  /** Something never arrives. */
  loads?: boolean
  /** More people than `organization()` has. */
  people?: typeof manyPeople
  /** The link's invitation, as the address's hash carries it. */
  invitation?: string
  /** Before the picture. */
  act?: () => Promise<unknown>
}

const WEB = '/api/projects/acme/web'
const fails = () => json({ error: 'The database is not answering' }, 500)
const offline = () => Promise.reject(new TypeError('Failed to fetch'))
const click = (role: 'button' | 'link', name: string | RegExp) => () =>
  userEvent.click(page.getByRole(role, { name }).first())
const project = (path: string) => `/acme/web/settings${path}`
const workspace = (path: string) => `/workspaces/acme/settings${path}`

const PAGES: Record<string, Scene> = {
  'account profile': { url: '/account/profile', shows: 'Chrome on Windows' },
  'account notifications': { url: '/account/notifications', shows: 'overdue' },
  'account appearance': { url: '/account/appearance', shows: 'Outline changed areas' },
  'account shortcuts': { url: '/account/shortcuts', shows: 'Pro' },
  'workspace hub': { url: workspace(''), shows: 'Storage' },
  'workspace general': { url: workspace('/general'), shows: 'Delete workspace' },
  'workspace members': { url: workspace('/members'), shows: 'katherine' },
  'workspace sign-in': { url: workspace('/sign-in'), shows: 'mail.example.test' },
  'workspace storage': { url: workspace('/storage'), shows: '365 days' },
  'workspace integrations': { url: workspace('/integrations'), shows: 'acme-group' },
  'workspace integration': {
    url: workspace('/integrations/slack/id-slack'),
    shows: 'web-reviews',
    routes: integrationRoutes,
  },
  'workspace projects': { url: workspace('/projects'), shows: 'Docs' },
  'project hub': { url: project(''), shows: 'Ignore regions' },
  'project general': { url: project('/general'), shows: 'Delete project' },
  'project members': { url: project('/members'), shows: 'Grace' },
  'project token': { url: project('/token'), shows: 'otate' },
  'project reviews': { url: project('/reviews'), shows: 'Overdue' },
  'project ignore regions': { url: project('/ignore-regions'), shows: 'checkout / payment' },
  'project ignore regions of one': {
    url: project('/ignore-regions/checkout%20%2F%20payment'),
    shows: 'checkout / payment',
    routes: baselineRoutes,
  },
  'project webhooks': {
    url: project('/webhooks'),
    shows: 'always/fails',
    routes: () => ({ [`GET ${WEB}/settings`]: projectSettings({ webhooks: webhooks() }) }),
  },
  'project sites': { url: project('/sites'), shows: 'Storybook' },
  'instance overview': { url: '/instance/overview', shows: 'Accounts' },
  'instance accounts': { url: '/instance/accounts', shows: 'Former Colleague' },
  'instance workspaces': { url: '/instance/workspaces', shows: 'Old experiments' },
  'instance settings': { url: '/instance/settings', shows: 'Instance' },
  'instance health': { url: '/instance/health', shows: 'Cookies on www' },
}

const invited = {
  invitation: 'inv1&email=ada@example.test',
  url: '/account/profile',
  shows: "You're invited",
}

const STATES: Record<string, Scene> = {
  invitation: invited,
  'not found': { url: '/acme/web/nothing/here', shows: "doesn't exist" },
  'loading settings': {
    url: project('/general'),
    shows: 'General',
    routes: () => ({ [`GET ${WEB}/settings`]: pending }),
    loads: true,
    // The pictures are taken without animations, so the skeleton's short delay never ends.
    act: async () => {
      const rows = await vi.waitUntil(() => document.querySelector('[data-slot="skeleton-list"]'))
      if (rows.parentElement) rows.parentElement.style.opacity = '1'
    },
  },
  'failed settings': {
    url: workspace('/storage'),
    shows: "couldn't be loaded",
    routes: () => ({ 'GET /api/workspaces/acme/storage': fails }),
  },
  'offline settings': {
    url: workspace('/integrations'),
    shows: "couldn't be loaded",
    routes: () => ({ 'GET /api/workspaces/acme/integrations': offline }),
  },
  'a page that broke': {
    url: workspace('/storage'),
    shows: 'This page stopped working',
    routes: () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      return { 'GET /api/workspaces/acme/storage': { projects: 'nonsense' } }
    },
  },
  'no access to the instance': {
    url: '/instance/accounts',
    shows: 'Instance admins only',
    routes: () => ({
      ...memberRoutes(),
      'GET /api/instance/accounts': () => json({ error: 'Not allowed' }, 403),
    }),
  },
  'a member in project settings': {
    url: project(''),
    shows: 'Ignore regions',
    routes: memberRoutes,
  },
  'a member in members': {
    url: workspace('/members'),
    shows: 'Grace',
    routes: memberRoutes,
  },
  'no webhooks': { url: project('/webhooks'), shows: 'No webhooks' },
  'no integrations': {
    url: workspace('/integrations'),
    shows: 'ntegration',
    routes: () => ({ 'GET /api/workspaces/acme/integrations': integrations({ integrations: [] }) }),
  },
  'many people': { url: workspace('/members'), shows: 'Person 60', people: manyPeople },
  'many projects': {
    url: workspace('/storage'),
    shows: 'Project 80',
    routes: () => ({ 'GET /api/workspaces/acme/storage': storage({ projects: manyProjects() }) }),
  },
  'many accounts': {
    url: '/instance/accounts',
    shows: 'Person 20',
    routes: () => ({ 'GET /api/instance/accounts': accounts(60) }),
  },
  'unsaved changes': {
    url: project('/general'),
    shows: 'Default branch',
    act: () => userEvent.fill(page.getByRole('textbox', { name: 'URL slug' }), 'website'),
  },
  'a change that failed': {
    url: project('/general'),
    shows: 'Default branch',
    routes: () => ({
      [`PATCH ${WEB}/settings`]: () => json({ error: 'That slug is taken' }, 409),
    }),
    act: async () => {
      await userEvent.fill(page.getByRole('textbox', { name: 'URL slug' }), 'website')
      await userEvent.click(page.getByRole('button', { name: 'Save details' }))
      await expect.element(page.getByText('That slug is taken').first()).toBeVisible()
    },
  },
  'deleting a project': {
    url: project('/general'),
    shows: 'Delete project',
    act: click('button', 'Delete project'),
  },
  'rotating the token': {
    url: project('/token'),
    shows: 'otate',
    act: click('button', /otate/),
  },
  inviting: { url: workspace('/members'), shows: 'Grace', act: click('button', 'Invite') },
  'adding an integration': {
    url: workspace('/integrations'),
    shows: 'acme-group',
    act: click('button', 'Add integration'),
  },
  'creating a project': {
    url: workspace('/projects'),
    shows: 'Docs',
    act: async () => {
      await click('button', 'New project')()
      await expect.element(page.getByRole('dialog', { name: 'New project' })).toBeVisible()
    },
  },
}

const SIGN_IN: Record<string, Scene> = {
  'sign in, invited': {
    ...invited,
    url: '/',
    shows: 'Continue with GitHub',
    routes: signedOut,
    signedOut: true,
  },
  'sign in': { url: '/', shows: 'Continue with GitHub', routes: signedOut, signedOut: true },
  'sign in, password only': {
    url: '/',
    shows: 'Sign in to CirCI',
    routes: () => signedOut({ sso: [], email: false, workspaceSso: false }),
    signedOut: true,
  },
  'sign in, wrong password': {
    url: '/',
    shows: 'Continue with GitHub',
    routes: signedOut,
    signedOut: true,
    act: async () => {
      await userEvent.fill(page.getByLabelText('Email', { exact: true }), 'ada@example.test')
      await userEvent.click(page.getByRole('button', { name: 'Sign in', exact: true }))
      await expect.element(page.getByRole('alert').first()).toBeVisible()
    },
  },
  'sign in, emailed code': {
    url: '/',
    shows: 'Continue with GitHub',
    routes: signedOut,
    signedOut: true,
    act: click('button', 'Email me a code'),
  },
  'sign in, workspace': {
    url: '/',
    shows: 'Continue with GitHub',
    routes: signedOut,
    signedOut: true,
    act: click('button', 'Continue with SSO'),
  },
  'setup, account': {
    url: '/',
    shows: 'Setup code',
    routes: () => ({ 'GET /api/setup': { needed: true } }),
    signedOut: true,
  },
  'setup, errors': {
    url: '/',
    shows: 'Setup code',
    routes: () => ({ 'GET /api/setup': { needed: true } }),
    signedOut: true,
    act: click('button', 'Continue'),
  },
  'setup, storage': {
    url: '/',
    shows: 'Check again',
    routes: () => ({ 'GET /api/capabilities': capabilities({ setupPending: true }) }),
  },
  'setup, project': {
    url: '/',
    shows: 'Check again',
    routes: () => ({ 'GET /api/capabilities': capabilities({ setupPending: true }) }),
    act: click('button', 'Continue'),
  },
}

beforeEach(() => {
  fixedClock()
  onTestFinished(() => {
    vi.restoreAllMocks()
  })
})

/** The font the page's title asks for first, and whether it arrived: a fallback would go unnoticed. */
function expectTitleFont() {
  const title = page.getByRole('heading', { level: 1 }).element()
  const [family = ''] = getComputedStyle(title).fontFamily.split(',')
  const name = family.replaceAll(/["']/g, '')
  const arrived = [...document.fonts].some(
    (face) => face.family.replaceAll(/["']/g, '') === name && face.status === 'loaded',
  )
  expect([name, arrived]).toEqual(['Anybody Variable', true])
}

/** The sign-in and CI token pages name the address they are open at, whose port the test run picks. */
function sameHost() {
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  while (texts.nextNode()) {
    const text = texts.currentNode
    if (text.nodeValue?.includes(window.location.host))
      text.nodeValue = text.nodeValue.replaceAll(window.location.host, 'circi.example.test')
  }
}

const named = (scenes: Record<string, Scene>) => Object.entries(scenes)

describe.each([...named(PAGES), ...named(STATES), ...named(SIGN_IN)])(
  'next settings/%s',
  (name, scene) => {
    // Keyboard shortcuts has no page on a phone: its address leads to the profile.
    const devices = DEVICES.filter((d) => name !== 'account shortcuts' || d !== 'phone')
    describe.each(devices)('%s', (device) => {
      it.each(MODES)('%s', async (mode) => {
        const auth = mockAuthClient({ listSessions: () => Promise.resolve(sessions()) })
        auth.organization.getFullOrganization.mockResolvedValue({
          data: organization(scene.people?.()),
          error: null,
        })
        vi.spyOn(auth.organization, 'getInvitation').mockResolvedValue({
          data: { organizationName: 'Globex', role: 'member', email: 'ada@example.test' },
          error: null,
        })
        if (scene.signedOut) setSignedInUser(null)
        if (scene.invitation) {
          window.location.hash = `#invite=${scene.invitation}`
          onTestFinished(() => {
            window.location.hash = ''
          })
        }
        const ready = await openNext(
          scene.url,
          scene.shows,
          device,
          mode,
          { ...settingsRoutes(), ...scene.routes?.() },
          !scene.loads,
        )
        if (scene.act) {
          await scene.act()
          await ready()
        }
        if (name in SIGN_IN) expectTitleFont()
        sameHost()
        await expect(page).toMatchScreenshot(`next ${name}/${device}/${mode}`)
      })
    })
  },
)
