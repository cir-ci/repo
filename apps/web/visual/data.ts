import type {
  Activity,
  Build,
  Comment,
  Inbox,
  Insights,
  Review,
  Sidebar,
  Snapshot,
  Triage,
} from '@circi/api'

import { detail, image, shot } from '#test/features/builds/fake-build-api.tsx'
import { fullReport } from '#test/features/insights/fixtures.ts'
import { overview, projectInfo, sidebarModel, sidebarProject } from '#test/support/fixtures.ts'

/**
 * The server the visual tests run against: one workspace, "acme", with two projects, answered by
 * path. Built when a test asks (after it has pinned the clock), so every date is the same each run.
 */

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

export const project = { slug: 'web', name: 'Web App' }
export const workspace = { slug: 'acme', name: 'Acme Inc' }
export const ada = { id: 'u1', name: 'Ada Lovelace', image: null }
export const grace = { id: 'u2', name: 'Grace Hopper', image: null }
export const alan = { id: 'u3', name: 'Alan Turing', image: null }

export const counts = (over: Partial<Build.Counts> = {}): Build.Counts => ({
  added: 0,
  removed: 0,
  changed: 0,
  unchanged: 42,
  failed: 0,
  total: 42,
  ...over,
})

const build = (number: number, age: number, over: Partial<Build.ListItem>): Build.ListItem => ({
  id: `b${number}`,
  number,
  name: 'default',
  commitSha: `${number}c4f1e90ab27d3658`,
  branch: 'main',
  prNumber: null,
  status: 'complete',
  conclusion: 'no_changes',
  reviewStatus: 'approved',
  createdAt: ago(age),
  counts: counts(),
  author: { login: 'grace', name: 'Grace Hopper', avatarUrl: null },
  ...over,
})

/** One build in each state a list row can show. */
const builds = (): Build.ListItem[] => [
  build(9, 4 * MINUTE, {
    branch: 'feature/search',
    prNumber: 44,
    status: 'processing',
    conclusion: null,
    reviewStatus: 'pending',
  }),
  build(8, 50 * MINUTE, {
    branch: 'fix/upload-limit',
    prNumber: 43,
    status: 'error',
    conclusion: null,
    reviewStatus: 'pending',
  }),
  build(7, 2 * HOUR, {
    branch: 'feature/checkout',
    prNumber: 42,
    conclusion: 'changes_detected',
    reviewStatus: 'pending',
    counts: counts({ changed: 3, added: 1, removed: 1, unchanged: 37 }),
  }),
  build(6, 5 * HOUR, {}),
  build(5, 27 * HOUR, {
    branch: 'feature/new-header',
    prNumber: 41,
    conclusion: 'changes_detected',
    reviewStatus: 'rejected',
    counts: counts({ changed: 6, unchanged: 36 }),
  }),
  build(4, 50 * HOUR, {
    conclusion: 'changes_detected',
    counts: counts({ changed: 2, unchanged: 40 }),
  }),
]

/** A changed screenshot with images named after it, not by a running count: the pictures stay the same. */
export const pictured = (
  name: string,
  status: 'changed' | 'added' | 'removed' | 'unchanged',
  over: Partial<Build.DiffItem> = {},
): Build.DiffItem => {
  const key = name.replaceAll(/[^a-z]/g, '')
  const side = (kind: string) => ({ ...image(`${kind}${key}`), thumbnail: null })
  return shot(name, status, {
    id: `d-${key}`,
    head: status === 'removed' ? null : { ...side('head'), metadata: {} },
    base: status === 'added' ? null : side('base'),
    diff: status === 'changed' ? image(`diff${key}`) : null,
    ...over,
  })
}

const buildDetail = (): Build.Detail => {
  const diffs = [
    pictured('checkout / payment', 'changed', { score: 0.0241, changedPixels: 2890 }),
    pictured('checkout / address', 'changed'),
    pictured('home / hero', 'changed', {
      review: {
        decision: 'approved',
        reviewer: { id: grace.id, name: grace.name },
        at: ago(30 * MINUTE),
        reason: null,
      },
    }),
    pictured('checkout / receipt', 'added'),
    pictured('checkout / legacy', 'removed'),
    pictured('pricing', 'unchanged'),
    pictured('about', 'unchanged'),
  ]
  return detail(
    { createdAt: ago(2 * HOUR), completedAt: ago(2 * HOUR - 3 * MINUTE) },
    { project: projectInfo(), diffs },
  )
}

const comments = (): Comment.Item[] => [
  {
    id: 'c1',
    parentId: null,
    snapshotName: 'checkout / payment',
    region: { x: 24, y: 200, width: 160, height: 44 },
    regionSide: 'current',
    body: 'Is the wider button on purpose?',
    author: grace,
    createdAt: ago(HOUR),
    editedAt: null,
    deletedAt: null,
    mine: false,
    canDelete: false,
  },
]

const activity = (): Activity.Event[] => [
  { type: 'uploaded', at: ago(2 * HOUR) },
  { type: 'completed', at: ago(2 * HOUR - 3 * MINUTE) },
  { type: 'review_requested', at: ago(HOUR), reviewer: ada, by: grace },
]

const history = (): Snapshot.History => ({ defaultBranch: 'main', default: [], branch: null })

export const inboxItem = (id: string, age: number, over: Partial<Inbox.Item>): Inbox.Item => ({
  id,
  kind: 'review_requested',
  createdAt: ago(age),
  readAt: null,
  snoozedUntil: null,
  payload: {},
  actor: grace,
  build: {
    number: 7,
    name: 'default',
    branch: 'feature/checkout',
    prNumber: 42,
    commitSha: '7c4f1e90ab27d3658',
    status: 'complete',
    reviewStatus: 'pending',
  },
  changes: { changed: 3, added: 1, removed: 1, unchanged: 37, failed: 0 },
  request: { dueAt: null, overdueByMs: 0 },
  project,
  workspace,
  alsoInReviews: true,
  ...over,
})

const inbox = (): Inbox.List => {
  const rejected = inboxItem('n2', 27 * HOUR, {
    kind: 'build_rejected',
    actor: alan,
    payload: { reason: 'The logo moved' },
    readAt: ago(20 * HOUR),
    request: null,
    alsoInReviews: false,
  })
  return {
    tab: 'for-you',
    unread: 2,
    items: [
      inboxItem('n1', HOUR, {}),
      inboxItem('n3', 3 * HOUR, { kind: 'build_approved', request: null, alsoInReviews: false }),
      {
        ...rejected,
        build: rejected.build && { ...rejected.build, number: 5, reviewStatus: 'rejected' },
      },
    ],
  }
}

export const request = (
  number: number,
  age: number,
  over: Partial<Review.Request>,
): Review.Request => ({
  id: `r${number}`,
  state: 'open',
  createdAt: ago(age),
  dueAt: null,
  overdueByMs: 0,
  snoozedUntil: null,
  snoozeKind: null,
  closedAt: null,
  decision: null,
  reason: null,
  baseline: { number: 6, branch: 'main' },
  reviewer: ada,
  requestedBy: grace,
  requestedByName: grace.name,
  flakyChanges: 0,
  build: {
    number,
    name: 'default',
    branch: 'feature/checkout',
    prNumber: 42,
    commitSha: '7c4f1e90ab27d3658',
    status: 'complete',
    conclusion: 'changes_detected',
    reviewStatus: 'pending',
  },
  project: { ...project, diffThreshold: 0.01 },
  workspace,
  changes: { changed: 3, added: 1, removed: 1, unchanged: 37, failed: 0 },
  changedScreenshots: [
    { name: 'checkout / payment', score: 0.31, sha256: 'headcheckoutpayment', thumbnail: null },
    { name: 'checkout / address', score: 0.024, sha256: 'headcheckoutaddress', thumbnail: null },
  ],
  ...over,
})

const reviews = (): Review.List => ({
  tab: 'for-you',
  requests: [
    request(7, 2 * HOUR, { dueAt: new Date(Date.now() + 3 * HOUR).toISOString() }),
    request(5, 30 * HOUR, { dueAt: ago(6 * HOUR), overdueByMs: 6 * HOUR, requestedBy: alan }),
  ],
})

export const triageItem = (key: string, over: Partial<Triage.Item>): Triage.Item => ({
  kind: 'flaky',
  key,
  snapshotName: key,
  project,
  build: {
    number: 6,
    branch: 'main',
    commitSha: '6c4f1e90ab27d3658',
    status: 'complete',
    createdAt: ago(5 * HOUR),
  },
  assignee: null,
  snoozedUntil: null,
  snoozeKind: null,
  snoozed: false,
  history: [],
  reason: null,
  error: null,
  blocking: 0,
  ...over,
})

const triage = (): Triage.Queue => ({
  items: [
    triageItem('home / hero', {
      blocking: 2,
      assignee: { ...ada, auto: true },
      history: Array.from({ length: 10 }, (_, i) => ({ number: i + 1, changed: i % 2 === 1 })),
    }),
    triageItem('pricing', { kind: 'no_baseline' }),
    triageItem('build:8', {
      kind: 'failed',
      snapshotName: null,
      error: '2 files over the 25 MB limit',
      build: {
        number: 8,
        branch: 'fix/upload-limit',
        commitSha: '8c4f1e90ab27d3658',
        status: 'error',
        createdAt: ago(50 * MINUTE),
      },
    }),
  ],
  rotation: { members: [ada], onTriage: ada, until: '2026-11-16T12:00:00.000Z' },
})

const sidebar = (): Sidebar.Model =>
  sidebarModel({
    projects: [
      sidebarProject({ pinned: true, triage: 3, siteCount: 1 }),
      sidebarProject({ slug: 'docs', name: 'Docs', color: 'moss' }),
    ],
    inboxUnread: 2,
    reviews: 2,
    triageAssigned: 1,
  })

const settings = () => ({
  canManage: true,
  settings: {
    name: 'Web App',
    slug: 'web',
    defaultBranch: 'main',
    diffThreshold: 0.001,
    autoApproveDefaultBranch: false,
    blockMergeOnChanges: true,
    flakyBlocksMerge: null,
    retentionDays: 30,
    reviewTargetHours: 24,
    staticHostingEnabled: true,
    sitesFromActions: false,
    sitesArtifactName: 'circi-site',
    sitesArtifactSiteName: null,
  },
  appearance: { color: 'slate', icon: null },
  workspace: { flakyBlocksMerge: true },
  webhooks: [],
  webhookEvents: ['build.completed', 'build.reviewed'],
  github: { configured: false, webhookUrl: 'https://circi.test/webhooks/github', link: null },
  sitesConfigured: true,
  sitesFromActionsResult: null,
})

const insights = (): Insights.Report => fullReport()

const WEB = '/api/projects/acme/web'

/** Every answer, by path (`getRoutes`). */
export const answers = (): Record<string, unknown> => ({
  '/api/setup': { needed: false },
  '/api/auth-methods': { password: true, email: false, sso: [] },
  '/api/capabilities': {
    canCreateWorkspace: false,
    instanceAdmin: false,
    manageableWorkspaces: [],
    refusingWorkspaces: [],
  },
  '/api/instance/notices': {},
  '/api/projects': {
    projects: [
      overview('acme', 'web', { name: 'Web App' }),
      overview('acme', 'docs', { name: 'Docs', color: 'moss' }),
    ],
  },
  '/api/workspaces/acme/sidebar': sidebar(),
  '/api/workspaces/acme/views': { views: [] },
  '/api/workspaces/acme/insights': insights(),
  '/api/inbox': inbox(),
  '/api/inbox/unread': { unread: 2 },
  '/api/reviews': reviews(),
  [WEB]: { project: projectInfo(), builds: builds(), gitAttention: null },
  [`${WEB}/flaky`]: { builds: 10, flaky: [] },
  [`${WEB}/triage`]: triage(),
  [`${WEB}/settings`]: settings(),
  [`${WEB}/members`]: {
    canManage: true,
    members: [ada, grace, alan].map(({ id, name, image: avatar }) => ({
      id,
      name,
      image: avatar,
      email: `${id}@example.test`,
      role: 'member',
      addedAt: '2026-05-01T00:00:00.000Z',
    })),
  },
  [`${WEB}/rules`]: { canManage: true, rules: [], rotation: { startsOn: null, members: [] } },
  [`${WEB}/ignore-regions`]: { regions: [], snapshots: [] },
  [`${WEB}/builds/7`]: buildDetail(),
  [`${WEB}/builds/7/comments`]: { comments: comments() },
  [`${WEB}/builds/7/activity`]: { events: activity() },
  [`${WEB}/builds/7/issues`]: { issues: [], trackers: [] },
  [`${WEB}/snapshots/${encodeURIComponent('checkout / payment')}/history`]: history(),
  [`${WEB}/snapshots/${encodeURIComponent('home / hero')}/history`]: history(),
})

/** A footprint (24 by 15 cells) with a block of change in it. */
export const footprint = (left: number, top: number, width: number, height: number): string =>
  Array.from({ length: 360 }, (_, i) => {
    const [x, y] = [i % 24, Math.floor(i / 24)]
    const inside = x >= left && x < left + width && y >= top && y < top + height
    return inside ? (x === left || y === top ? '1' : '6') : '0'
  }).join('')
