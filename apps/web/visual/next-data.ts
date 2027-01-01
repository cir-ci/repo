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
} from './data.ts'

/** What the next design's pictures have on top of `data.ts`: titles, footprints, views and the workspace's triage. */

/** A footprint (24 by 15 cells) with a block of change in it. */
const footprint = (left: number, top: number, width: number, height: number): string =>
  Array.from({ length: 360 }, (_, i) => {
    const [x, y] = [i % 24, Math.floor(i / 24)]
    const inside = x >= left && x < left + width && y >= top && y < top + height
    return inside ? (x === left || y === top ? '1' : '6') : '0'
  }).join('')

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

const reviewed = (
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
  }),
  triageItem('home / carousel', {
    history: commits(3),
    project: { slug: 'docs', name: 'Docs' },
  }),
  triageItem('pricing', { kind: 'no_baseline' }),
  triageItem('build:8', {
    kind: 'failed',
    snapshotName: null,
    error: '2 files over the 25 MB limit',
    assignee: { ...grace, auto: false },
  }),
]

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
const REVIEW_TABS: readonly Review.Tab[] = ['for-you', 'reviewed', 'created', 'snoozed', 'all-open']

/** Which tab a request asks for; the first when it names none. */
function tabOf<T extends string>(call: FakeRequest, tabs: readonly [T, ...T[]] | readonly T[]): T {
  const asked = new URLSearchParams(call.search).get('tab')
  const found = tabs.find((t) => t === asked) ?? tabs[0]
  if (found === undefined) throw new Error('No tabs to choose from')
  return found
}

/** Every answer as `fakeFetch` takes them. */
export function nextRoutes(): Record<string, unknown> {
  const table: Record<string, unknown> = {
    ...answers(),
    '/api/workspaces/acme/sidebar': sidebar(),
    '/api/workspaces/acme/views/counts': counts(),
    '/api/workspaces/acme/triage': workspaceTriage(),
  }
  const routes: Record<string, unknown> = Object.fromEntries(
    Object.entries(table).map(([path, body]) => [`GET ${path}`, () => body]),
  )
  routes['GET /api/inbox'] = (call: FakeRequest) => inbox(tabOf(call, INBOX_TABS))
  routes['GET /api/reviews'] = (call: FakeRequest) => reviews(tabOf(call, REVIEW_TABS))
  routes['PUT /api/workspaces/acme/last-opened'] = {}
  return routes
}
