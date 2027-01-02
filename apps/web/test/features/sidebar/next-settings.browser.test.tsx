import { createMemoryHistory } from '@tanstack/react-router'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { createAppRouter } from '#app/router.tsx'
import tile from '#features/auth/logo.svg'
import mark from '#features/auth/mark.svg'
import { NEXT_REVIEW_KEY } from '#lib/stores/next-review-store.ts'
import { mockAuthClient, setSignedInUser } from '#test/support/auth-client.ts'
import { deferred, fakeFetch, json } from '#test/support/fetch.ts'
import { renderPage } from '#test/support/render.tsx'

import {
  memberRoutes,
  organization,
  sessions,
  settingsRoutes,
  sidebar,
  signedOut,
} from '../../../visual/settings-data.ts'

const WEB = '/api/projects/acme/web'
let answers: Record<string, unknown>

beforeEach(() => {
  answers = settingsRoutes()
  const auth = mockAuthClient({ listSessions: () => Promise.resolve(sessions()) })
  auth.organization.getFullOrganization.mockResolvedValue({ data: organization(), error: null })
})

async function open(url: string, viewport: [number, number] = [1280, 800]) {
  const calls = fakeFetch(answers)
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [url] }) })
  const rendered = await renderPage(null, { router, design: 'next', viewport })
  return { ...rendered, router, calls }
}

const asMember = () => Object.assign(answers, memberRoutes())

const drawer = () => page.getByRole('complementary', { name: 'Settings drawer' })
const link = (name: string) => drawer().getByRole('link', { name, exact: true })
/** The menu's entries, in order. */
const entries = () =>
  [...document.querySelectorAll('[data-drawer] a')]
    .map((a) => a.textContent?.trim())
    .filter((name) => !name?.startsWith('Back to'))
const current = () =>
  [...document.querySelectorAll('[data-drawer] a[aria-current]')].map((a) => a.textContent?.trim())

/** What the instance's admin sees of the workspace's own section, the instance's aside. */
const ofWorkspace = () => {
  const names = entries()
  return names.slice(names.indexOf('Keyboard shortcuts') + 1, names.lastIndexOf('Overview'))
}

const ACCOUNT = ['Profile', 'Notifications', 'Appearance', 'Keyboard shortcuts']

describe("the settings drawer is settings' menu", () => {
  it('has every page for an instance admin who manages the workspace', async () => {
    await open('/acme/web/settings/general')
    await expect.element(link('CI token')).toBeVisible()
    await expect.element(link('Health')).toBeVisible()
    expect(entries()).toEqual([
      'Profile',
      'Notifications',
      'Appearance',
      'Keyboard shortcuts',
      'Overview',
      'General',
      'Members',
      'Sign-in and domains',
      'Integrations',
      'Storage and retention',
      'Overview',
      'General',
      'Members',
      'CI token',
      'Reviews and triage',
      'Webhooks',
      'Ignore regions',
      'Sites',
      'Docs',
      'All projects',
      'Overview',
      'Accounts',
      'All workspaces',
      'Instance settings',
      'Health',
    ])
  })

  it('leaves out what a member may not change, and the instance', async () => {
    asMember()
    await open('/acme/web/settings')
    await expect.element(link('Ignore regions')).toBeVisible()
    expect(entries()).toEqual([
      'Profile',
      'Notifications',
      'Appearance',
      'Keyboard shortcuts',
      'Members',
      'Overview',
      'Members',
      'Ignore regions',
      'Docs',
      'All projects',
    ])
  })

  it.each([
    ['/account/notifications', 'Notifications'],
    ['/workspaces/acme/settings/storage', 'Storage and retention'],
    ['/acme/web/settings/webhooks', 'Webhooks'],
    ['/instance/health', 'Health'],
  ])('marks one entry at %s', async (url, name) => {
    await open(url)
    await expect.poll(current).toEqual([name])
  })

  it.each(['labs', 'old'])(
    'has only the overview of %s, which an instance admin is outside of or which is deleted',
    async (slug) => {
      answers[`GET /api/workspaces/${slug}/sidebar`] = sidebar(true)
      await open(`/workspaces/${slug}/settings`)
      await expect.element(link('Health')).toBeVisible()
      await expect.poll(ofWorkspace).toEqual(['Overview'])
    },
  )

  it('has no section for a workspace that does not exist', async () => {
    await open('/workspaces/nope/settings/general')
    await expect.element(link('Health')).toBeVisible()
    await expect.poll(ofWorkspace).toEqual([])
  })

  it('has none for a member either', async () => {
    asMember()
    await open('/workspaces/nope/settings/members')
    await expect.element(link('Profile')).toBeVisible()
    await expect.poll(entries).toEqual(ACCOUNT)
  })

  it('keeps the project being set up when an account page opens', async () => {
    const { router } = await open('/acme/web/settings/webhooks')
    await userEvent.click(link('Profile'))
    await expect.poll(() => router.state.location.pathname).toBe('/account/profile')
    await expect.element(link('Webhooks')).toBeVisible()
  })
})

const slug = () => page.getByRole('textbox', { name: 'URL slug' })
const save = () => page.getByRole('button', { name: 'Save details' })

describe('a settings form', () => {
  it('offers Save only with something to save, and Discard puts it back', async () => {
    await open('/acme/web/settings/general')
    await expect.element(slug()).toHaveValue('web')
    expect(save().query()).toBeNull()
    await userEvent.fill(slug(), 'website')
    await expect.element(save()).toBeVisible()
    await userEvent.click(page.getByRole('button', { name: 'Discard' }))
    await expect.element(slug()).toHaveValue('web')
    expect(save().query()).toBeNull()
  })

  it('says that it is saving, then what went wrong, and keeps what was typed', async () => {
    const answer = deferred<Response>()
    answers[`PATCH ${WEB}/settings`] = () => answer.promise
    await open('/acme/web/settings/general')
    await userEvent.fill(slug(), 'website')
    await userEvent.click(save())
    await expect.element(save()).toHaveTextContent('Saving…')
    answer.resolve(json({ error: 'That slug is taken' }, 409))
    await expect.element(page.getByText('That slug is taken').first()).toBeVisible()
    await expect.element(slug()).toHaveValue('website')
  })

  it('has the reviews page’s bar only while there is something to save', async () => {
    await open('/acme/web/settings/reviews')
    const box = page.getByRole('checkbox', { name: /Close review requests/ })
    await expect.element(box).toBeVisible()
    const button = page.getByRole('button', { name: 'Save changes' })
    expect(button.query()).toBeNull()
    await userEvent.click(box)
    await expect.element(button).toBeVisible()
  })
})

describe('appearance', () => {
  it('keeps how a build is reviewed in this browser', async () => {
    await open('/account/appearance')
    const names = page.getByRole('switch', { name: /^Show screenshot names/ })
    await expect.element(names).not.toBeChecked()
    await userEvent.click(names)
    await expect.element(names).toBeChecked()
    const outlines = page.getByRole('switch', { name: /^Outline changed areas/ })
    await expect.element(outlines).toBeChecked()
    await userEvent.click(outlines)
    await expect.element(outlines).not.toBeChecked()
    await expect.element(names).toBeChecked()
    expect(JSON.parse(localStorage.getItem(NEXT_REVIEW_KEY) ?? '')).toEqual({
      names: true,
      outlines: false,
    })
  })
})

describe('a page that is not there', () => {
  it('has the pane’s header and a way back', async () => {
    await open('/acme/web/nothing/here')
    await expect.element(page.getByRole('heading', { level: 1, name: 'Not found' })).toBeVisible()
    await expect.element(page.getByRole('link', { name: 'list of projects' })).toBeVisible()
  })
})

describe('a page that breaks', () => {
  it('leaves the menu working, under a header of its own', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => {
      vi.restoreAllMocks()
    })
    answers['GET /api/workspaces/acme/storage'] = { projects: 'nonsense' }
    await open('/workspaces/acme/settings/storage')
    await expect
      .element(page.getByRole('heading', { name: 'This page stopped working' }))
      .toBeVisible()
    await expect.element(page.getByRole('heading', { level: 1, name: 'Error' })).toBeVisible()
    await userEvent.click(link('Profile'))
    await expect.element(page.getByRole('heading', { level: 1, name: 'Profile' })).toBeVisible()
  })
})

const left = (el: Element) => el.getBoundingClientRect().left

// The headings are hidden from assistive technology: each row says it all.
const heading = (title: string) =>
  [...document.querySelectorAll('main [aria-hidden="true"] > span')].find(
    (el) => el.textContent === title,
  )!

describe('the members table', () => {
  it.each([1440, 820])('keeps every column clear of the next at %ipx', async (width) => {
    await open('/workspaces/acme/settings/members', [width, 900])
    await expect.element(page.getByText('8 projects')).toBeVisible()
    const text = document.createRange()
    text.selectNodeContents(page.getByText('8 projects').element())
    expect(text.getBoundingClientRect().right).toBeLessThanOrEqual(left(heading('Role')))
    expect(left(page.getByText('Grace Hopper').element())).toBeCloseTo(left(heading('Name')), 0)
    expect(left(page.getByText('u2@example.test').element())).toBeCloseTo(left(heading('Email')), 0)
  })
})

describe('a choice in a settings row', () => {
  it('shows the whole of what it inherits', async () => {
    await open('/acme/web/settings/general')
    const value = page.getByText(/^Inherit from workspace \(currently: o/)
    await expect.element(value).toBeVisible()
    const el = value.element()
    expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth)
  })
})

describe('the logo outside the app', () => {
  beforeEach(() => {
    answers = signedOut()
    setSignedInUser(null)
  })

  it('is the mark, as on the rail', async () => {
    await open('/')
    await expect.element(page.getByLabelText('Email', { exact: true })).toBeVisible()
    const logo = document.querySelector('main img, [class*="_head_"] img')
    expect(logo?.getAttribute('src')).toBe(mark)
  })

  it('is the tile without the switch', async () => {
    fakeFetch(answers)
    const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) })
    await renderPage(null, { router })
    await expect.element(page.getByLabelText('Email', { exact: true })).toBeVisible()
    const logo = document.querySelector('main img, [class*="_head_"] img')
    expect(logo?.getAttribute('src')).toBe(tile)
  })
})

describe('signing in', () => {
  it('has the fields a password manager looks for', async () => {
    answers = signedOut()
    setSignedInUser(null)
    await open('/')
    const email = page.getByLabelText('Email', { exact: true })
    await expect.element(email).toHaveAttribute('autocomplete', 'username')
    const password = page.getByLabelText('Password', { exact: true })
    await expect.element(password).toHaveAttribute('autocomplete', 'current-password')
    await expect.element(password).toHaveAttribute('type', 'password')
  })
})
