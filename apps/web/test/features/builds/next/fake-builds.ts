import type { Build, Project, WorkspaceBuilds } from '@circi/api'

import { buildState } from '#features/builds/build-state.ts'
import type { FakeRequest } from '#test/support/fetch.ts'
import { projectInfo } from '#test/support/fixtures.ts'

/** A footprint (24 by 15 cells) with a block of change in it. */
export const footprint = (left: number, top: number, width: number, height: number): string =>
  Array.from({ length: 360 }, (_, i) => {
    const [x, y] = [i % 24, Math.floor(i / 24)]
    const inside = x >= left && x < left + width && y >= top && y < top + height
    return inside ? (x === left || y === top ? '1' : '6') : '0'
  }).join('')

/** A build of a list: changes waiting for a review, unless `over` says otherwise. */
export function listed(number: number, over: Partial<Build.ListItem> = {}): Build.ListItem {
  return {
    id: `b${number}`,
    number,
    name: 'default',
    title: `Change ${number}`,
    commitSha: `${String(number).padStart(4, '0')}c4f1e90ab27d3658`,
    branch: `feature/${number}`,
    prNumber: 100 + number,
    status: 'complete',
    conclusion: 'changes_detected',
    reviewStatus: 'pending',
    createdAt: new Date(Date.UTC(2026, 0, 1) + number * 3_600_000).toISOString(),
    counts: { added: 0, removed: 0, changed: 2, unchanged: 40, failed: 0, total: 42 },
    preview: [
      { name: 'checkout / payment', status: 'changed', footprint: footprint(4, 5, 12, 6) },
      { name: 'home / hero', status: 'changed', footprint: footprint(0, 0, 24, 4) },
    ],
    author: { login: 'grace', name: 'Grace Hopper', avatarUrl: null },
    ...over,
  }
}

type Listed = Build.ListItem & { project?: { slug: string; name: string } }

const PAGE = 50

/**
 * The server's two builds lists and their counts over `builds`, filtered and paged as the real one
 * does: the newest first, a page after the build a cursor names. `state.builds` can change between
 * requests.
 */
export function buildsServer(state: {
  builds: Listed[]
  gitAttention?: Project.BuildsResponse['gitAttention']
}) {
  const matching = (params: URLSearchParams) => {
    const is = (key: string, value: string | null | undefined) => {
      const asked = params.get(key)
      return asked === null || asked === value
    }
    const q = params.get('q')?.toLowerCase()
    return state.builds
      .filter(
        (b) =>
          is('state', buildState(b).kind) &&
          is('branch', b.branch) &&
          is('author', b.author && `login:${b.author.login}`) &&
          is('name', b.name) &&
          is('project', b.project?.slug) &&
          (params.get('without') !== 'author' || !b.author) &&
          (params.get('without') !== 'branch' || !b.branch) &&
          (q === undefined ||
            `${b.title ?? ''} ${b.branch ?? ''} #${b.number}`.toLowerCase().includes(q)),
      )
      .toSorted((a, b) =>
        params.get('order') === 'oldest' ? a.number - b.number : b.number - a.number,
      )
  }
  const page = (params: URLSearchParams, at: (b: Listed) => string) => {
    const all = matching(params)
    const before = params.get('before')
    const order = params.get('order') === 'oldest' ? 1 : -1
    const cursor = before === null ? undefined : state.builds.find((b) => at(b) === before)
    const from = cursor?.number ?? (before === null ? undefined : Number(before))
    const rest = from === undefined ? all : all.filter((b) => (b.number - from) * order > 0)
    return { builds: rest.slice(0, PAGE), more: rest.length > PAGE }
  }
  const counts = (params: URLSearchParams): WorkspaceBuilds.Counts => {
    const all = matching(new URLSearchParams([...params].filter(([k]) => k !== 'project')))
    const groups = new Map<string | null, { label: string | null; count: number }>()
    for (const b of all) {
      const group = params.get('group')
      const [key, label] =
        group === 'author'
          ? [b.author ? `login:${b.author.login}` : null, b.author?.name ?? null]
          : group === 'branch'
            ? [b.branch, null]
            : [buildState(b).kind, null]
      const found = groups.get(key)
      if (found) found.count++
      else groups.set(key, { label, count: 1 })
    }
    return {
      total: all.length,
      groups: [...groups]
        .map(([key, g]) => Object.assign({ key }, g))
        .toSorted((a, b) => b.count - a.count)
        .slice(0, 100),
    }
  }
  return {
    project: (call: FakeRequest): Project.BuildsResponse => ({
      project: projectInfo(),
      builds: page(new URLSearchParams(call.search), (b) => String(b.number)).builds,
      gitAttention: state.gitAttention ?? null,
    }),
    workspace: (call: FakeRequest) => {
      const { builds, more } = page(new URLSearchParams(call.search), (b) => b.id)
      return {
        builds: builds.map((b) => Object.assign({ project: { slug: 'web', name: 'Web App' } }, b)),
        next: more ? (builds.at(-1)?.id ?? null) : null,
      }
    },
    counts: (call: FakeRequest) => counts(new URLSearchParams(call.search)),
  }
}
