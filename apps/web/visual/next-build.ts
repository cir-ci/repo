import type { Build, Comment } from '@circi/api'

import { detail, image, shot } from '#test/features/builds/fake-build-api.tsx'
import { footprint } from '#test/features/builds/next/fake-builds.ts'
import { type FakeRequest, json } from '#test/support/fetch.ts'
import { projectInfo } from '#test/support/fixtures.ts'

import { ago, HOUR, MINUTE } from './data.ts'

const grace = { id: 'u2', name: 'Grace Hopper', image: null }

/** A page of 1280 by 960, as builds with footprints and changed areas have them. */
const screen = (
  name: string,
  status: NonNullable<Build.DiffItem['status']>,
  over: Partial<Build.DiffItem> = {},
): Build.DiffItem => {
  const key = name.replaceAll(/[^a-z]/g, '')
  const side = (kind: string) => ({ ...image(`${kind}${key}`, 1280, 960), thumbnail: null })
  const changed = status === 'changed'
  return shot(name, status, {
    id: `d-${key}`,
    head: status === 'removed' ? null : { ...side('head'), metadata: {} },
    base: status === 'added' ? null : side('base'),
    diff: changed ? image(`diff${key}`, 1280, 960) : null,
    footprint: changed ? footprint(1, 10, 11, 3) : null,
    // The heading moved a little, and the button did.
    changedAreas: changed
      ? [
          [0.06, 0.2, 0.56, 0.08],
          [0.06, 0.66, 0.4, 0.16],
        ]
      : null,
    ...over,
  })
}

const reviewed = (decision: 'approved' | 'rejected', reason: string | null = null) => ({
  decision,
  reviewer: { id: grace.id, name: grace.name },
  at: ago(30 * MINUTE),
  reason,
})

const diffs = (): Build.DiffItem[] => [
  screen('checkout / payment', 'changed', { score: 0.0241, changedPixels: 29_614 }),
  screen('checkout / address', 'changed', { score: 0.008 }),
  screen('home / hero', 'changed', { review: reviewed('approved') }),
  screen('home / footer', 'changed', { review: reviewed('rejected', 'The links wrap') }),
  screen('search / results', 'changed', { footprint: footprint(13, 1, 8, 12) }),
  screen('checkout / receipt', 'added'),
  screen('checkout / legacy', 'removed'),
  ...['pricing', 'about', 'contact', 'terms'].map((name) => screen(name, 'unchanged')),
]

export const reviewedBuild = (
  build: Partial<Build.Detail['build']> = {},
  over: Partial<Build.Detail> = {},
): Build.Detail =>
  detail(
    {
      title: 'Redesign the checkout payment step',
      author: { login: 'grace', name: 'Grace Hopper', avatarUrl: null },
      prNumber: 42,
      branch: 'feature/checkout',
      createdAt: ago(2 * HOUR),
      completedAt: ago(2 * HOUR - 3 * MINUTE),
      ...build,
    },
    { project: projectInfo(), diffs: diffs(), ...over },
  )

export const unreadable = () =>
  reviewedBuild(
    {},
    {
      diffs: [
        ...diffs(),
        shot('broken', 'failed', { id: 'd-broken', errorMessage: 'This is not a PNG image.' }),
      ],
    },
  )

/** The first screenshot of the build with other images, or as it has become. */
export const firstShot = (over: Partial<Build.DiffItem>) =>
  reviewedBuild({}, { diffs: diffs().map((d, i) => (i === 0 ? Object.assign({}, d, over) : d)) })

/** An image that never comes (`never`) or can't be loaded (`broken`), as `fake-files.ts` serves it. */
export const arriving = (how: 'never' | 'broken') => {
  const head = image(`pic-${how}-${Math.random().toString(36).slice(2)}`, 1280, 960)
  return firstShot({ head: { ...head, thumbnail: null, metadata: {} } })
}

/** A full-page screenshot, ten times as tall as a window. */
export const longPage = () =>
  firstShot({
    head: { ...image('headlong', 1280, 12_400), thumbnail: null, metadata: {} },
    base: { ...image('baselong', 1280, 12_400), thumbnail: null },
    changedAreas: [[0.06, 0.02, 0.56, 0.03]],
  })

/** A full page whose only change is near its end. */
export const lowChange = () => {
  const { head, base } = longPage().diffs[0] ?? {}
  return firstShot({ head, base, changedAreas: [[0.06, 0.95, 0.56, 0.01]] })
}

/** The baseline of the first screenshot can't be loaded. */
export const lostBaseline = () =>
  firstShot({ base: { ...image('pic-broken-base', 1280, 960), thumbnail: null } })

/** Nothing changed, in a project where a person approves such a build. */
export const unchangedBuild = () =>
  reviewedBuild(
    { conclusion: 'no_changes', reviewStatus: 'pending' },
    { diffs: diffs().filter((d) => d.status === 'unchanged') },
  )

const comments = (): Comment.Item[] => [
  {
    id: 'c1',
    parentId: null,
    snapshotName: 'checkout / payment',
    region: { x: 0.06, y: 0.66, width: 0.4, height: 0.16 },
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

const WEB = '/api/projects/acme/web'
export const BUILD = `GET ${WEB}/builds/7`
export const REVIEW = `POST ${WEB}/builds/7/snapshots/review`

/** What the review of `first` (build 7 of Web App) asks for; a decision changes it as the server's would. */
export function buildRoutes(first: Build.Detail = reviewedBuild()): Record<string, unknown> {
  let build = first
  return {
    [BUILD]: () => build,
    [`GET ${WEB}/builds/7/comments`]: () => ({ comments: comments() }),
    [REVIEW]: (call: FakeRequest) => {
      const body: { snapshotNames: string[]; decision: 'approved' | 'rejected' } = JSON.parse(
        JSON.stringify(call.body),
      )
      build = {
        ...build,
        diffs: build.diffs.map((d) =>
          body.snapshotNames.includes(d.name)
            ? Object.assign({}, d, { review: reviewed(body.decision) })
            : d,
        ),
      }
      return {
        build: { reviewStatus: 'pending' },
        undo: { id: 'undo-1', expiresAt: ago(-10 * MINUTE) },
      }
    },
  }
}

/** The first decision fails, and by the next look somebody else has decided that screenshot. */
export function overtakenRoutes(): Record<string, unknown> {
  let build = reviewedBuild()
  return {
    ...buildRoutes(),
    [BUILD]: () => build,
    [REVIEW]: () => {
      build = firstShot({ review: reviewed('rejected', 'The button is too wide') })
      return json({ error: 'Down for a moment' }, 503)
    },
  }
}

export const refused =
  (error: string, status = 503) =>
  () =>
    json({ error }, status)
