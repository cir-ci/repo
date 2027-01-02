import type { Inbox, Review, Sidebar, Triage, View } from '@circi/api'

import type { FakeRequest } from '#test/support/fetch.ts'
import { sidebarModel, sidebarProject } from '#test/support/fixtures.ts'

import {
  ada,
  ago,
  alan,
  answers,
  grace,
  HOUR,
  inboxItem,
  MINUTE,
  request,
  triageItem,
  footprint,
} from './data.ts'
import { buildRoutes } from './next-builds.ts'
import { queueDetails, SHARD_ERROR } from './queue-data.ts'

/** What the next design's pictures have on top of `data.ts`: titles, footprints, views and the workspace's triage. */

const view = (id: string, name: string, position: number, pinned = true): View.Item => ({
  id,
  name,
  filters: {},
  pinned,
  position,
  project: null,
  createdAt: '2026-05-01T00:00:00.000Z',
})

const sidebar = (): Sidebar.Model =>
  sidebarModel({
    projects: [
      sidebarProject({ pinned: true, triage: 3, siteCount: 1, needsReview: 4 }),
      sidebarProject({ slug: 'docs', name: 'Docs', color: 'moss', needsReview: 1 }),
      sidebarProject({ slug: 'design-system', name: 'Design system', color: 'plum' }),
    ],
    views: [
      view('v1', 'Waiting for me', 0),
      view('v2', 'Failing on main', 1),
      view('v3', 'Everything from release branches', 2, false),
    ],
    inboxUnread: 2,
    reviews: 3,
    triageAssigned: 1,
  })

const titled = (item: Inbox.Item, title: string | null, number = 7): Inbox.Item => ({
  ...item,
  build: item.build && { ...item.build, number, title },
})

const inbox = (tab: Inbox.Tab): Inbox.List => ({
  tab,
  unread: 2,
  items:
    tab === 'snoozed'
      ? [
          titled(
            inboxItem('n9', 9 * HOUR, { snoozedUntil: ago(-20 * HOUR) }),
            'Move the footer links',
            4,
          ),
        ]
      : [
          titled(inboxItem('n1', 12 * MINUTE, {}), 'Redesign the checkout payment step'),
          titled(
            inboxItem('n3', 3 * HOUR, {
              kind: 'mentioned',
              payload: { snippet: 'Is the wider button on purpose?' },
              request: null,
              alsoInReviews: false,
            }),
            'Redesign the checkout payment step',
          ),
          titled(
            inboxItem('n2', 27 * HOUR, {
              kind: 'build_rejected',
              actor: alan,
              payload: { reason: 'The logo moved' },
              readAt: ago(20 * HOUR),
              request: null,
              alsoInReviews: false,
            }),
            null,
            5,
          ),
        ],
})

export const reviewed = (
  number: number,
  title: string | null,
  drawing: string | null,
  over: Partial<Review.Request>,
): Review.Request => {
  const base = request(number, 2 * HOUR, over)
  return {
    ...base,
    build: {
      ...base.build,
      title,
      preview: [{ name: 'checkout / payment', status: 'changed', footprint: drawing }],
    },
  }
}

const reviews = (tab: Review.Tab): Review.List => ({
  tab,
  requests:
    tab === 'for-you'
      ? [
          reviewed(5, 'New header with search', footprint(0, 0, 24, 4), {
            dueAt: ago(6 * HOUR),
            overdueByMs: 6 * HOUR,
            requestedBy: alan,
          }),
          reviewed(7, 'Redesign the checkout payment step', footprint(4, 5, 12, 6), {}),
          // Made before builds had titles and footprints.
          reviewed(3, null, null, {}),
        ]
      : tab === 'snoozed'
        ? [
            reviewed(4, 'Move the footer links', footprint(0, 12, 24, 3), {
              snoozeKind: 'tomorrow',
              snoozedUntil: ago(-20 * HOUR),
            }),
          ]
        : [],
})

/** Ten commits, every other one a change until there are `changed`. */
const commits = (changed: number) =>
  Array.from({ length: 10 }, (_, i) => ({ number: i + 1, changed: i % 2 === 1 && i < changed * 2 }))

const triageItems = (): Triage.Item[] => [
  triageItem('home / hero', {
    blocking: 2,
    assignee: { ...ada, auto: true },
    history: commits(5),
    reason: {
      kind: 'flip_flop',
      flipFlop: {
        count: 4,
        threshold: 3,
        window: 10,
        returns: [
          { build: 4, backTo: 1 },
          { build: 6, backTo: 2 },
          { build: 8, backTo: 1 },
          { build: 10, backTo: 2 },
        ],
      },
    },
  }),
  triageItem('home / carousel', {
    history: commits(3),
    project: { slug: 'docs', name: 'Docs' },
  }),
  triageItem('pricing', { kind: 'no_baseline' }),
  triageItem('build:8', {
    kind: 'failed',
    snapshotName: null,
    build: { ...triageItem('build:8', {}).build, number: 8 },
    error: SHARD_ERROR,
    canRerun: false,
    assignee: { ...grace, auto: false },
  }),
]

const projectTriage = (slug: string): Triage.Queue => ({
  items: triageItems().filter((i) => i.project.slug === slug),
  rotation: { members: [ada], onTriage: ada, until: '2026-11-16T12:00:00.000Z' },
})

const workspaceTriage = (): Triage.WorkspaceList => ({
  items: triageItems(),
  next: null,
  counts: {
    open: { flaky: 2, no_baseline: 1, failed: 1, total: 4 },
    snoozed: 1,
    projects: [
      { slug: 'docs', name: 'Docs', open: 1 },
      { slug: 'web', name: 'Web App', open: 3 },
    ],
  },
})

const counts = (): View.Counts => ({
  counts: [
    { id: 'v1', count: 4, more: false },
    { id: 'v2', count: 100, more: true },
    { id: 'v3', count: 0, more: false },
  ],
})

const INBOX_TABS: readonly Inbox.Tab[] = ['for-you', 'everything', 'snoozed']
export const REVIEW_TABS: readonly Review.Tab[] = [
  'for-you',
  'reviewed',
  'created',
  'snoozed',
  'all-open',
]

/** Which tab a request asks for; the first when it names none. */
function tabOf<T extends string>(call: FakeRequest, tabs: readonly [T, ...T[]] | readonly T[]): T {
  const asked = new URLSearchParams(call.search).get('tab')
  const found = tabs.find((t) => t === asked) ?? tabs[0]
  if (found === undefined) throw new Error('No tabs to choose from')
  return found
}

/** The answers a test may want to change. */
export const inboxAnswer = (call: FakeRequest): Inbox.List => inbox(tabOf(call, INBOX_TABS))
export const reviewsAnswer = (call: FakeRequest): Review.List => reviews(tabOf(call, REVIEW_TABS))
export const triageAnswer = (): Triage.WorkspaceList => workspaceTriage()

/** Every answer as `fakeFetch` takes them. */
export function nextRoutes(): Record<string, unknown> {
  const table: Record<string, unknown> = {
    ...answers(),
    '/api/workspaces/acme/sidebar': sidebar(),
    '/api/workspaces/acme/views/counts': counts(),
    '/api/workspaces/acme/triage': workspaceTriage(),
    '/api/projects/acme/web/triage': projectTriage('web'),
    '/api/projects/acme/docs/triage': projectTriage('docs'),
  }
  const routes: Record<string, unknown> = Object.fromEntries(
    Object.entries(table).map(([path, body]) => [`GET ${path}`, () => body]),
  )
  routes['GET /api/inbox'] = inboxAnswer
  routes['GET /api/reviews'] = reviewsAnswer
  routes['PUT /api/workspaces/acme/last-opened'] = {}
  Object.assign(routes, queueDetails())
  Object.assign(routes, buildRoutes())
  return routes
}
