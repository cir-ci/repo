import type { Build, Comment, Snapshot } from '@circi/api'

import { detail } from '#test/features/builds/fake-build-api.tsx'
import type { FakeRequest } from '#test/support/fetch.ts'
import { projectInfo } from '#test/support/fixtures.ts'

import { ada, ago, alan, counts, footprint, grace, HOUR, MINUTE, pictured } from './data.ts'

/** What the next design's queues (Inbox, Reviews, Triage) ask about the item that is selected. */

/** The failed build's message, as the server writes it. */
export const SHARD_ERROR =
  'Timed out waiting for 1 of 2 shard(s): shard 2. The CI job(s) that should have uploaded them probably failed or never ran.'

const changed = (name: string, score: number, areas: Build.DiffItem['changedAreas']) =>
  pictured(name, 'changed', {
    score,
    changedAreas: areas ?? null,
    footprint: footprint(4, 5, 12, 6),
  })

const shots = (): Build.DiffItem[] => [
  changed('checkout / payment', 0.0241, [[0.06, 0.66, 0.4, 0.16]]),
  changed('checkout / address', 0.0102, [
    [0.06, 0.1, 0.4, 0.05],
    [0.06, 0.66, 0.4, 0.16],
  ]),
  {
    ...changed('home / hero', 0.0042, [[0.06, 0.66, 0.4, 0.16]]),
    review: {
      decision: 'approved',
      reviewer: { id: grace.id, name: grace.name },
      at: ago(30 * MINUTE),
      reason: null,
    },
  },
  pictured('checkout / receipt', 'added'),
  pictured('checkout / legacy', 'removed'),
  pictured('pricing', 'unchanged'),
]

const WEB = '/api/projects/acme/web'

/** A phone-sized or full-page screenshot that changed `at` percent down, and maybe below that. */
const tall = (name: string, height: number, at: number, below?: number): Build.DiffItem => {
  const side = (kind: string) => ({
    sha256: `${kind}tall-${height}-${at}`,
    width: 390,
    height,
    thumbnail: `${kind}tall-${height}-${at}-thumb`,
  })
  const area = (percent: number): [number, number, number, number] => [
    0.5,
    percent / 100,
    0.4,
    32 / height,
  ]
  return {
    ...changed(name, 0.0031, [area(at), ...(below === undefined ? [] : [area(below)])]),
    base: side('base'),
    head: { ...side('head'), metadata: {} },
  }
}

const buildOf = (number: number, over: Partial<Build.Detail['build']>, diffs = shots()) =>
  detail(
    {
      id: `b${number}`,
      number,
      createdAt: ago(2 * HOUR),
      completedAt: ago(2 * HOUR - 3 * MINUTE),
      counts: counts({ changed: 3, added: 1, removed: 1, unchanged: 37 }),
      ...over,
    },
    { project: projectInfo(), diffs },
  )

/** The build's screenshots are longer than a brief shows. */
export const tallBuild = () => ({
  [`GET ${WEB}/builds/7`]: buildOf(
    7,
    { title: 'Redesign the checkout payment step', branch: 'feature/checkout', prNumber: 42 },
    [
      tall('phone / checkout', 844, 80),
      tall('page / pricing', 1950, 80),
      tall('page / docs', 6000, 97),
      tall('page / home', 1950, 10, 60),
    ],
  ),
})

const comment = (id: string, over: Partial<Comment.Item>): Comment.Item => ({
  id,
  parentId: null,
  snapshotName: null,
  region: null,
  regionSide: 'current',
  body: '',
  author: grace,
  createdAt: ago(HOUR),
  editedAt: null,
  deletedAt: null,
  mine: false,
  canDelete: false,
  ...over,
})

const comments = (): Comment.List => ({
  comments: [
    comment('c1', {
      snapshotName: 'checkout / payment',
      body: 'Is the wider button on purpose?',
    }),
    comment('c2', { author: alan, body: 'The address form lost its helper text.' }),
  ],
})

/** Ten commits whose picture flips between two images at every other one, as the triage items say. */
const history = (name: string): Snapshot.History => {
  const key = name.replaceAll(/[^a-z]/g, '')
  return {
    defaultBranch: 'main',
    default: Array.from({ length: 10 }, (_, i) => {
      const number = 10 - i
      const flipped = Math.floor(number / 2) % 2 === 1
      return {
        build: {
          number,
          branch: 'main',
          status: 'complete' as const,
          reviewStatus: 'approved' as const,
          createdAt: ago((i + 1) * 5 * HOUR),
        },
        status: number % 2 === 0 ? ('changed' as const) : ('unchanged' as const),
        approvedBy: null,
        image: {
          sha256: `${flipped ? 'head' : 'base'}${key}`,
          width: 400,
          height: 300,
          thumbnail: null,
        },
      }
    }),
    branch: null,
  }
}

const DOCS = '/api/projects/acme/docs'

/** Build 7, for a test that changes it. */
export const buildAnswer = (): Build.Detail =>
  buildOf(7, {
    title: 'Redesign the checkout payment step',
    branch: 'feature/checkout',
    prNumber: 42,
  })

/** Their answers, as `fakeFetch` takes them. */
export function queueDetails(): Record<string, unknown> {
  const table: Record<string, unknown> = {
    [`${WEB}/builds/3`]: buildOf(3, { title: null }),
    [`${WEB}/builds/4`]: buildOf(4, { title: 'Move the footer links' }),
    [`${WEB}/builds/5`]: buildOf(5, {
      title: 'New header with search',
      branch: 'feature/new-header',
      prNumber: 41,
    }),
    [`${WEB}/builds/7`]: buildAnswer(),
    [`${WEB}/builds/8`]: buildOf(
      8,
      {
        status: 'error',
        conclusion: null,
        branch: 'main',
        prNumber: null,
        errorMessage: SHARD_ERROR,
        canRerun: false,
        counts: counts({ unchanged: 0, total: 0 }),
      },
      [],
    ),
    // Build 10 of the flaky screenshot's commits, compared with the one before.
    [`${WEB}/builds/10`]: {
      ...buildOf(10, { title: null, branch: 'main', prNumber: null }),
      baseline: { number: 9, commitSha: 'fedcba9876543210', branch: 'main' },
    },
    [`${WEB}/builds/7/comments`]: comments(),
  }
  for (const n of [3, 4, 5]) table[`${WEB}/builds/${n}/comments`] = { comments: [] }
  for (const n of [3, 4, 5, 7])
    table[`${WEB}/builds/${n}/activity`] = {
      events: [
        { type: 'review_requested', at: ago(2 * HOUR), reviewer: ada, by: grace },
        ...(n === 7
          ? [{ type: 'review_requested', at: ago(HOUR), reviewer: { ...grace }, by: null }]
          : []),
      ],
    }
  const routes: Record<string, unknown> = Object.fromEntries(
    Object.entries(table).map(([path, body]) => [`GET ${path}`, () => body]),
  )
  for (const [base, names] of [
    [WEB, ['home / hero', 'pricing', 'checkout / payment']],
    [DOCS, ['home / carousel']],
  ] as const)
    for (const name of names)
      routes[`GET ${base}/snapshots/${encodeURIComponent(name)}/history`] = (_call: FakeRequest) =>
        history(name)
  return routes
}
