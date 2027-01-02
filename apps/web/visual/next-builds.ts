import type { Build } from '@circi/api'

import { buildsServer, footprint, listed } from '#test/features/builds/next/fake-builds.ts'

import { ago, HOUR, MINUTE } from './data.ts'

const author = (login: string, name: string) => ({ login, name, avatarUrl: null })
const ada = author('ada', 'Ada Lovelace')

const alan = author('alan', 'Alan Turing')

const PRINTS = [
  footprint(4, 5, 12, 6),
  footprint(0, 0, 24, 4),
  footprint(13, 1, 8, 12),
  footprint(0, 12, 24, 3),
  footprint(2, 2, 6, 10),
]

/** What changed in a build: this many screenshots, the first 3 with a footprint. */
const changes = (
  changed: number,
  added = 0,
  removed = 0,
): Pick<Build.ListItem, 'counts' | 'preview'> => ({
  counts: {
    changed,
    added,
    removed,
    unchanged: 42 - changed - removed,
    failed: 0,
    total: 42 + added,
  },
  preview: [
    ...Array.from({ length: changed }, () => 'changed' as const),
    ...Array.from({ length: added }, () => 'added' as const),
    ...Array.from({ length: removed }, () => 'removed' as const),
  ]
    .slice(0, 3)
    .map((status, i) => ({
      name: `screen ${i}`,
      status,
      footprint: status === 'changed' ? (PRINTS[(changed + i) % PRINTS.length] ?? null) : null,
    })),
})

const build = (
  number: number,
  age: number,
  title: string | null,
  over: Partial<Build.ListItem>,
): Build.ListItem =>
  listed(number, { title, createdAt: ago(age), prNumber: null, branch: 'main', ...over })

const passed = (): Partial<Build.ListItem> => ({
  conclusion: 'no_changes',
  reviewStatus: 'approved',
  ...changes(0),
})
const waiting = (): Partial<Build.ListItem> => ({
  status: 'processing',
  conclusion: null,
  ...changes(0),
})

/** A project's builds, several in each state, as a busy week leaves them. */
export const nextBuilds = (): Build.ListItem[] => [
  build(21, 2 * MINUTE, 'Lazy-load the charts', {
    ...waiting(),
    status: 'uploading',
    branch: 'perf/charts',
    prNumber: 52,
    author: alan,
  }),
  build(20, 9 * MINUTE, 'Add search to the docs', {
    ...waiting(),
    branch: 'feature/search',
    prNumber: 51,
    author: ada,
  }),
  build(19, 26 * MINUTE, 'New empty states for projects and builds', {
    ...changes(4, 2),
    branch: 'feature/empty-states',
    prNumber: 50,
    author: ada,
  }),
  build(18, 41 * MINUTE, 'Raise the upload limit', {
    ...waiting(),
    status: 'error',
    branch: 'fix/upload-limit',
    prNumber: 49,
    author: alan,
  }),
  build(7, 2 * HOUR, 'Redesign the checkout payment step', {
    ...changes(3, 1, 1),
    branch: 'feature/checkout',
    prNumber: 42,
  }),
  build(
    17,
    3 * HOUR,
    'Tighter spacing in tables, so a laptop shows ten more rows without scrolling',
    {
      ...changes(9),
      branch: 'feature/dense-tables',
      prNumber: 48,
      author: alan,
    },
  ),
  build(16, 5 * HOUR, null, { ...changes(1), branch: 'release/2.4', name: 'storybook' }),
  build(15, 7 * HOUR, 'Bump the icon set', { ...passed(), prNumber: 47, author: ada }),
  build(14, 9 * HOUR, 'Move the footer links', {
    ...changes(2),
    branch: 'feature/footer',
    prNumber: 46,
    reviewStatus: 'rejected',
    author: alan,
  }),
  build(13, 22 * HOUR, 'Dark mode for the invoices page', {
    ...changes(5),
    reviewStatus: 'approved',
    prNumber: 45,
    author: ada,
  }),
  build(12, 27 * HOUR, 'New header with search', {
    ...changes(6, 0, 1),
    reviewStatus: 'approved',
    prNumber: 41,
  }),
  build(11, 30 * HOUR, 'Fix a typo on the pricing page', { ...passed(), prNumber: 40 }),
  build(10, 49 * HOUR, 'Add a currency picker', {
    ...changes(2, 1),
    reviewStatus: 'approved',
    author: null,
  }),
  build(9, 52 * HOUR, 'Update dependencies', { ...passed(), author: alan }),
  build(5, 80 * HOUR, 'Round the avatar corners', {
    ...changes(0),
    status: 'expired',
    conclusion: null,
    preview: [],
    author: ada,
  }),
]

/** The next design's answers for the two lists of builds, over `nextBuilds`. */
export function buildRoutes(): Record<string, unknown> {
  const server = buildsServer({ builds: nextBuilds() })
  return {
    'GET /api/projects/acme/web': server.project,
    'GET /api/workspaces/acme/builds': server.workspace,
    'GET /api/workspaces/acme/builds/counts': server.counts,
  }
}
