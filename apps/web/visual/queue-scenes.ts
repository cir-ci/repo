import type { Inbox, Review, Triage } from '@circi/api'

import { fullReport, summary } from '#test/features/insights/fixtures.ts'
import { type FakeRequest, json, pending } from '#test/support/fetch.ts'

import { ago, ada, alan, footprint, HOUR, inboxItem, triageItem } from './data.ts'
import { nextRoutes, REVIEW_TABS, reviewed } from './next-data.ts'
import { tallBuild } from './queue-data.ts'

/** One picture: an address, what the server answers, and a text that says the page has drawn. */
export interface Scene {
  url: string
  shows: string
  /** On a phone, where nothing is selected until it is chosen. */
  phoneShows?: string
  routes: () => Record<string, unknown>
  /** Keys pressed once it has drawn, and the text they bring. */
  press?: { keys: string; shows: string }
  /** Its requests never end. */
  loads?: boolean
}

type Routes = Record<string, unknown>

const withRoutes = (change: (routes: Routes) => Routes) => () => {
  const routes = nextRoutes()
  return { ...routes, ...change(routes) }
}
const failing = () => json({ error: 'The server had a problem. Try again in a minute.' }, 500)
const offline = () => Promise.reject(new TypeError('Failed to fetch'))

const notifications = (items: Inbox.Item[]) => ({
  'GET /api/inbox': (call: FakeRequest): Inbox.List => ({
    tab: 'for-you',
    unread: items.filter((i) => !i.readAt).length,
    items: call.search.includes('snoozed') ? [] : items,
  }),
})

const titled = (id: string, hours: number, title: string, over: Partial<Inbox.Item> = {}) => {
  const item = inboxItem(id, hours * HOUR, over)
  return { ...item, build: item.build && { ...item.build, title } }
}

const INBOX: Record<string, Scene> = {
  'inbox request': {
    url: '/inbox?item=n1',
    shows: 'Grace Hopper requested your review',
    routes: nextRoutes,
  },
  'inbox mention': {
    url: '/inbox?item=n3',
    shows: 'on checkout / payment',
    routes: withRoutes(() =>
      notifications([
        titled('n3', 3, 'Redesign the checkout payment step', {
          kind: 'mentioned',
          payload: { snippet: 'Is the wider button', commentId: 'c1' },
          request: null,
          alsoInReviews: false,
        }),
      ]),
    ),
  },
  'inbox failed build': {
    url: '/inbox?item=n4',
    shows: 'Fix it',
    routes: withRoutes(() => {
      const item = inboxItem('n4', HOUR, {
        kind: 'triage_assigned',
        actor: null,
        payload: { label: 'Build #8', count: 1 },
        request: null,
        changes: null,
        alsoInReviews: false,
      })
      return notifications([
        {
          ...item,
          build: item.build && { ...item.build, number: 8, status: 'error', branch: 'main' },
        },
      ])
    }),
  },
  'inbox connection': {
    url: '/inbox?item=n5',
    shows: 'the token was revoked',
    routes: withRoutes(() =>
      notifications([
        inboxItem('n5', HOUR, {
          kind: 'connection_needs_attention',
          actor: null,
          build: null,
          project: null,
          payload: { name: 'GitHub', reason: 'the token was revoked', git: true },
          request: null,
          changes: null,
          alsoInReviews: false,
        }),
      ]),
    ),
  },
  'inbox not chosen': {
    url: '/inbox',
    shows: 'Redesign the checkout',
    phoneShows: 'Choose a notification',
    routes: nextRoutes,
  },
  'inbox hundreds': {
    url: '/inbox?item=n150',
    shows: 'Change 150',
    routes: withRoutes(() =>
      notifications(
        Array.from({ length: 300 }, (_, i) =>
          titled(`n${i + 1}`, i, `Change ${i + 1}`, i % 3 ? { readAt: ago(HOUR) } : {}),
        ),
      ),
    ),
  },
  'inbox empty': {
    url: '/inbox',
    shows: "You're caught up",
    routes: withRoutes(() => notifications([])),
  },
  'inbox approve all': {
    url: '/inbox?item=n1',
    shows: 'requested your review',
    routes: nextRoutes,
    press: { keys: '{Shift>}a{/Shift}', shows: 'full comparisons are in the review' },
  },
  'inbox link gone': {
    url: '/inbox?item=nope',
    shows: "That notification isn't here",
    routes: nextRoutes,
  },
  'inbox loading': {
    url: '/inbox',
    shows: 'Inbox',
    loads: true,
    routes: withRoutes(() => ({ 'GET /api/inbox': pending })),
  },
  'inbox error': {
    url: '/inbox',
    shows: 'The server had a problem',
    routes: withRoutes(() => ({ 'GET /api/inbox': failing })),
  },
  'inbox offline': {
    url: '/inbox',
    shows: "couldn't be loaded",
    routes: withRoutes(() => ({ 'GET /api/inbox': offline })),
  },
}

const reviews = (for_: Partial<Record<Review.Tab, Review.Request[]>>) => ({
  'GET /api/reviews': (call: FakeRequest): Review.List => {
    const asked = new URLSearchParams(call.search).get('tab')
    const tab = REVIEW_TABS.find((t) => t === asked) ?? 'for-you'
    return { tab, requests: for_[tab] ?? [] }
  },
})

const checkout = (over: Partial<Review.Request>) =>
  reviewed(7, 'Redesign the checkout payment step', footprint(4, 5, 12, 6), over)

const REVIEWS = '/workspaces/acme/reviews'

const REVIEW: Record<string, Scene> = {
  'reviews brief': {
    url: `${REVIEWS}?review=r7`,
    shows: 'Latest comments',
    routes: nextRoutes,
  },
  'reviews approve all': {
    url: `${REVIEWS}?review=r7`,
    shows: 'Latest comments',
    routes: nextRoutes,
    press: { keys: '{Shift>}a{/Shift}', shows: 'full comparisons are in the review' },
  },
  'reviews long screenshots': {
    url: `${REVIEWS}?review=r7`,
    shows: 'More changes further down',
    routes: withRoutes(tallBuild),
  },
  'reviews overdue': { url: REVIEWS, shows: 'Overdue by', routes: nextRoutes },
  'reviews snoozed': {
    url: `${REVIEWS}?tab=snoozed`,
    shows: 'Snoozed',
    routes: nextRoutes,
  },
  'reviews reviewed': {
    url: `${REVIEWS}?tab=reviewed`,
    shows: 'Decision',
    routes: withRoutes(() =>
      reviews({
        reviewed: [
          checkout({ state: 'done', decision: 'approved', closedAt: ago(HOUR) }),
          checkout({ id: 'r8', state: 'done', decision: 'rejected', closedAt: ago(3 * HOUR) }),
        ],
      }),
    ),
  },
  'reviews created': {
    url: `${REVIEWS}?tab=created`,
    shows: 'Nudge',
    routes: withRoutes(() =>
      reviews({
        created: [checkout({ reviewer: alan, requestedBy: ada, requestedByName: ada.name })],
      }),
    ),
  },
  'reviews one': {
    url: REVIEWS,
    shows: 'Changed screenshots',
    routes: withRoutes(() => reviews({ 'for-you': [checkout({})] })),
  },
  'reviews hundreds': {
    url: REVIEWS,
    shows: 'Changed screenshots',
    routes: withRoutes(() =>
      reviews({
        'for-you': Array.from({ length: 300 }, (_, i) =>
          checkout({
            id: `r${i}`,
            ...(i < 40
              ? { dueAt: ago((300 - i) * HOUR), overdueByMs: (300 - i) * HOUR }
              : { dueAt: ago((40 - i - 1) * HOUR) }),
          }),
        ),
      }),
    ),
  },
  'reviews empty': {
    url: REVIEWS,
    shows: 'Nothing to review',
    routes: withRoutes(() => reviews({})),
  },
  'reviews link gone': {
    url: `${REVIEWS}?review=nope`,
    shows: "That review isn't here",
    routes: nextRoutes,
  },
  'reviews loading': {
    url: REVIEWS,
    shows: 'Reviews',
    loads: true,
    routes: withRoutes(() => ({ 'GET /api/reviews': pending })),
  },
  'reviews error': {
    url: REVIEWS,
    shows: 'The server had a problem',
    routes: withRoutes(() => ({ 'GET /api/reviews': failing })),
  },
  'reviews offline': {
    url: REVIEWS,
    shows: "couldn't be loaded",
    routes: withRoutes(() => ({ 'GET /api/reviews': offline })),
  },
}

const TRIAGE = '/workspaces/acme/triage'

const waiting = (items: Triage.Item[]) => {
  const of = (kind: Triage.Item['kind']) =>
    items.filter((i) => i.kind === kind && !i.snoozed).length
  return {
    'GET /api/workspaces/acme/triage': (call: FakeRequest): Triage.WorkspaceList => {
      const kind = new URLSearchParams(call.search).get('kind')
      return {
        items: items.filter((i) => !i.snoozed && (!kind || i.kind === kind)).slice(0, 100),
        next: null,
        counts: {
          open: {
            flaky: of('flaky'),
            no_baseline: of('no_baseline'),
            failed: of('failed'),
            total: items.length,
          },
          snoozed: 0,
          projects: items.length > 0 ? [{ slug: 'web', name: 'Web App', open: items.length }] : [],
        },
      }
    },
  }
}

const TRIAGES: Record<string, Scene> = {
  'triage flaky': {
    url: `${TRIAGE}?item=web/flaky:home+%2F+hero`,
    shows: 'the same image as',
    routes: nextRoutes,
  },
  'triage no baseline': {
    url: `${TRIAGE}?item=web/no_baseline:pricing`,
    shows: 'every upload shows it as new',
    routes: nextRoutes,
  },
  'triage failed': {
    url: `${TRIAGE}?item=web/failed:build:8`,
    shows: 'Fix it',
    routes: nextRoutes,
  },
  'triage project': {
    url: '/acme/docs/triage?item=flaky:home+%2F+carousel',
    shows: 'home / carousel',
    routes: nextRoutes,
  },
  'triage entry': {
    url: TRIAGE,
    shows: 'Last 10 commits',
    phoneShows: 'No baseline',
    routes: nextRoutes,
  },
  'triage one': {
    url: TRIAGE,
    shows: 'pricing',
    routes: withRoutes(() => waiting([triageItem('pricing', { kind: 'no_baseline' })])),
  },
  'triage hundreds': {
    url: TRIAGE,
    shows: 'page 1',
    routes: withRoutes(() => ({
      ...waiting(
        Array.from({ length: 300 }, (_, i) => triageItem(`page ${i + 1}`, { kind: 'no_baseline' })),
      ),
      'GET /api/projects/acme/web/snapshots/page%201/history': () => ({
        defaultBranch: 'main',
        default: [],
        branch: null,
      }),
    })),
  },
  'triage empty': {
    url: TRIAGE,
    shows: 'Triage is clear',
    routes: withRoutes(() => waiting([])),
  },
  'triage link gone': {
    url: `${TRIAGE}?item=web/flaky:nope`,
    shows: 'no longer in Triage',
    routes: nextRoutes,
  },
  'triage loading': {
    url: TRIAGE,
    shows: 'Triage',
    loads: true,
    routes: withRoutes(() => ({ 'GET /api/workspaces/acme/triage': pending })),
  },
  'triage error': {
    url: TRIAGE,
    shows: 'The server had a problem',
    routes: withRoutes(() => ({ 'GET /api/workspaces/acme/triage': failing })),
  },
  'triage offline': {
    url: TRIAGE,
    shows: "couldn't be loaded",
    routes: withRoutes(() => ({ 'GET /api/workspaces/acme/triage': offline })),
  },
}

const INSIGHTS = '/workspaces/acme/insights'
const report = (answer: unknown) => () =>
  ({ ...nextRoutes(), 'GET /api/workspaces/acme/insights': answer }) as Routes

const REPORTS: Record<string, Scene> = {
  'insights overview': { url: INSIGHTS, shows: 'Flakiest screenshots', routes: nextRoutes },
  'insights speed': {
    url: `${INSIGHTS}?report=speed`,
    shows: 'Time to decision',
    routes: nextRoutes,
  },
  'insights outcomes': {
    url: `${INSIGHTS}?report=outcomes`,
    shows: 'Why builds failed',
    routes: nextRoutes,
  },
  'insights waiting': {
    url: `${INSIGHTS}?report=waiting&range=90`,
    shows: 'Oldest waiting builds',
    routes: nextRoutes,
  },
  'insights flaky': {
    url: `${INSIGHTS}?report=flaky&project=web`,
    shows: 'Most changed screenshots',
    routes: nextRoutes,
  },
  'insights projects': {
    url: `${INSIGHTS}?report=projects`,
    shows: 'Storage by project',
    routes: nextRoutes,
  },
  'insights reviewers': {
    url: `${INSIGHTS}?report=reviewers`,
    shows: 'Reviewer load',
    routes: nextRoutes,
  },
  'insights hundreds': {
    url: `${INSIGHTS}?report=projects`,
    shows: 'Project 100',
    routes: report(() => {
      const full = fullReport()
      const [first] = full.projectsComparison
      return {
        ...full,
        projectsComparison: Array.from({ length: 100 }, (_, i) => ({
          ...first,
          project: { ...first?.project, slug: `p${i}`, name: `Project ${i + 1}` },
          builds: 400 - i,
        })),
      }
    }),
  },
  'insights empty': {
    url: INSIGHTS,
    shows: 'No data yet',
    routes: report(() =>
      fullReport({
        summary: summary({ buildsFinished: 0, buildsReviewed: 0, failedBuilds: 0 }),
        storage: { ...fullReport().storage, totalBytes: 0 },
        reviewers: [],
      }),
    ),
  },
  'insights loading': {
    url: INSIGHTS,
    shows: 'Insights',
    loads: true,
    routes: report(pending),
  },
  'insights error': { url: INSIGHTS, shows: 'The server had a problem', routes: report(failing) },
  'insights offline': { url: INSIGHTS, shows: "couldn't be loaded", routes: report(offline) },
}

export const scenes: Record<string, Scene> = { ...INBOX, ...REVIEW, ...TRIAGES, ...REPORTS }
