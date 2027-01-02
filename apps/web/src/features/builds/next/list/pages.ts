import type { Project, WorkspaceBuilds } from '@circi/api'
import {
  keepPreviousData,
  queryOptions,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import {
  type BuildFilters,
  hasFilters,
  parseFilters,
  STATE_LABEL,
  STATES,
  toQuery,
  toSearch,
} from '#features/builds/list/builds-filters.ts'
import type { GroupBy, Order } from '#features/builds/list/display-options.ts'
import { groupBuilds } from '#features/builds/list/display-options.ts'
import type { BuildRow } from '#features/builds/list/use-build-actions.tsx'
import {
  BUILDS_PAGE_SIZE,
  projectQuery,
  workspaceBuildsQuery,
} from '#features/projects/api/index.ts'
import { workspacePath } from '#lib/api-paths.ts'
import { getJson } from '#lib/http.ts'
import { livePoll } from '#lib/live.ts'
import { keys } from '#lib/query-keys.ts'
import { useListPlaceStore } from '#lib/stores/list-place-store.ts'

import type { Section } from './layout.ts'

type CountGroup = 'status' | 'author' | 'branch'

/** How many builds each group of a list holds, over every page. */
export const buildCountsQuery = (
  workspace: string,
  project: string | undefined,
  group: CountGroup,
  filters: BuildFilters,
) =>
  queryOptions({
    queryKey: keys.buildCounts(
      workspace,
      project ?? null,
      group,
      ...(hasFilters(filters) ? [toSearch(filters)] : []),
    ),
    queryFn: () => {
      const params = new URLSearchParams(toQuery(filters))
      params.set('group', group)
      if (project !== undefined) params.set('project', project)
      return getJson<WorkspaceBuilds.Counts>(
        `${workspacePath(workspace, 'builds', 'counts')}?${params}`,
      )
    },
    // Builds still being made change group by themselves.
    refetchInterval: (q) =>
      q.state.data?.groups.some((g) => g.key === 'uploading' || g.key === 'processing')
        ? livePoll(3_000)
        : false,
  })

/** One group to list: the filters that show exactly its builds. */
interface Part {
  key: string
  label: string
  count: number
  filters: BuildFilters
}

/** What an author group's key says when the server sent no name: the login without its prefix. */
const authorName = (key: string) => key.replace(/^(login|member):/, '')

/** What waits for a person comes first; builds still being made have nothing to do yet. */
const GROUP_ORDER = ['review' as const, ...STATES.filter((state) => state !== 'review')]

/** The groups of a counted list, in the order shown. */
export function partsOf(
  counts: WorkspaceBuilds.Counts,
  group: CountGroup,
  filters: BuildFilters,
): Part[] {
  const shown = counts.groups.filter((g) => g.count > 0)
  if (group === 'status') {
    return GROUP_ORDER.flatMap((state) => {
      const found = shown.find((g) => g.key === state)
      return found
        ? [
            {
              key: state,
              label: STATE_LABEL[state],
              count: found.count,
              filters: { ...filters, state },
            },
          ]
        : []
    })
  }
  return shown.map((g) => {
    if (g.key === null) {
      return {
        key: 'without',
        label: group === 'author' ? 'Unknown author' : 'No branch',
        count: g.count,
        filters: { ...filters, without: group },
      }
    }
    const { branchContains: _contains, ...rest } = filters
    return group === 'author'
      ? {
          key: g.key,
          label: g.label ?? authorName(g.key),
          count: g.count,
          filters: { ...filters, author: g.key },
        }
      : { key: g.key, label: g.key, count: g.count, filters: { ...rest, branch: g.key } }
  })
}

/** How many groups to load at once: the ones that fill a first window. */
const FIRST_ROWS = 20

/** How many pages to load between new builds and the pages that were here before giving those up. */
const FILLERS = 3

/** What both lists answer with, as far as paging goes. */
interface PageData {
  builds: readonly BuildRow[]
  /** The workspace list's cursor; a project's is its last build's number. */
  next?: string | null
}

interface Page {
  builds: readonly BuildRow[]
  /** The cursor of the page after it; undefined on the last one. */
  next: string | number | undefined
}

const NOTHING: ReadonlyMap<string, PageData> = new Map()

interface Model {
  sections: readonly Omit<Section, 'folded'>[]
  total: number | undefined
}

/**
 * The builds of a list, group by group and page by page. A group is a filter (`state=review`), so
 * the first builds of every group are one request away however many are before it, and its count is
 * the server's. Each page starts after the last build of the one before it, so a new build moves
 * the pages along and none is skipped. While another list loads (a filter), the last one stays.
 */
export function useBuildPages({
  workspace,
  project,
  filters,
  before,
  groupBy,
  order,
}: useBuildPages.Options): useBuildPages.Result {
  const queryClient = useQueryClient()
  const counted: CountGroup | undefined =
    groupBy === 'status' || groupBy === 'author' || groupBy === 'branch' ? groupBy : undefined
  const clean = parseFilters({ ...filters })
  const counts = useQuery({
    ...buildCountsQuery(workspace, project, counted ?? 'status', clean),
    placeholderData: keepPreviousData,
  })
  const ready = counts.data !== undefined && !counts.isPlaceholderData
  // Nothing counted: one page is still asked for, for what comes with it (`surrounds`).
  const groups = counted && ready ? partsOf(counts.data, counted, clean) : []
  const plain = !counted || (ready && groups.length === 0)
  const parts: Part[] = plain
    ? [{ key: '', label: '', count: ready ? counts.data.total : 0, filters: clean }]
    : groups

  const scope = JSON.stringify([workspace, project, clean, before, groupBy, order])
  const place = useListPlaceStore((state) => state.places[scope])
  const keep = useListPlaceStore((state) => state.keep)
  const [asked, setAsked] = useState<{ scope: string; pages: Readonly<Record<string, number>> }>()
  const pages = (asked?.scope === scope ? asked.pages : place?.pages) ?? {}
  // The pages last seen, by group and cursor. They stay while newer ones are on their way, and they
  // are what the list starts from when the person comes back to it.
  const [now, setNow] = useState<{ scope: string; held: ReadonlyMap<string, PageData> }>()
  // Only this hook fills `held`.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  const kept = place?.held as ReadonlyMap<string, PageData> | undefined
  const held = (now?.scope === scope ? now.held : kept) ?? NOTHING
  /** The pages with a row near the window: these are kept fresh, and the first of each group. */
  const [near, setNear] = useState<ReadonlySet<string>>(new Set())

  const pageOf = (data: PageData): Page => {
    const last = data.builds.at(-1)
    const next = project === undefined ? (data.next ?? undefined) : last?.number
    const full = data.builds.length >= BUILDS_PAGE_SIZE
    return { builds: data.builds, next: full || project === undefined ? next : undefined }
  }
  const pageQuery = (part: Part, cursor: string | number | undefined) =>
    project === undefined
      ? workspaceBuildsQuery(
          workspace,
          typeof cursor === 'string' ? cursor : undefined,
          part.filters,
          order,
        )
      : projectQuery(
          workspace,
          project,
          typeof cursor === 'number' ? cursor : before,
          part.filters,
          order,
        )

  // Every page wanted now, each after the last build of the one before it. When builds arrive on
  // top, every page would begin elsewhere: a page that is already here and begins inside the one
  // before it is used as it is, so only what is new is asked for.
  const wanted: {
    part: Part
    id: string
    first: boolean
    here: PageData | undefined
    query: ReturnType<typeof pageQuery>
  }[] = []
  const idOf = (part: Part, cursor: string | number | undefined) =>
    JSON.stringify([part.key, cursor ?? null])
  /** A page in the middle isn't here yet: the list before it stays until it is. */
  let gap = false
  let filled = 0
  for (const part of parts) {
    const many = pages[part.key] ?? (filled < FIRST_ROWS ? 1 : 0)
    filled += Math.max(1, part.count)
    let cursor: string | number | undefined
    // The pages that are here and not joined yet: with many new builds on top, a few pages lie
    // between the first one and them.
    const prefix = JSON.stringify([part.key]).slice(0, -1)
    const apart = new Map([...held].filter(([key]) => key.startsWith(`${prefix},`)))
    const most = Math.max(many, apart.size) + FILLERS
    const goesOn = (i: number) => i < many || (i > 0 && apart.size > 0 && i < most)
    for (let i = 0; goesOn(i); i++) {
      const query = pageQuery(part, cursor)
      const id = idOf(part, cursor)
      const here = queryClient.getQueryData<PageData>(query.queryKey) ?? held.get(id)
      wanted.push({ part, id, first: i === 0, here, query })
      if (!here) {
        if (i > 0 && apart.size > 0) gap = true
        break
      }
      const page = pageOf(here)
      const ids = new Set(page.builds.map((b) => b.id))
      for (const [key, data] of apart) {
        // All of it is here by now: as it was, or in the pages that were loaded instead.
        const last = data.builds.at(-1)
        if (key === id || !last || ids.has(last.id)) apart.delete(key)
      }
      if (page.next === undefined) break
      const inside = held.has(idOf(part, page.next))
        ? undefined
        : page.builds.findLast((b) => held.has(idOf(part, project === undefined ? b.id : b.number)))
      cursor = inside ? (project === undefined ? inside.id : inside.number) : page.next
    }
  }
  const results = useQueries({
    queries: wanted.map(({ id, first, here, query }) => ({
      // The two lists differ in what surrounds their builds; only the builds are read here.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      ...(query as ReturnType<typeof workspaceBuildsQuery>),
      // A live update asks for these again; the others are marked old, and asked for once near.
      enabled: first || here === undefined || near.has(id),
    })),
  })

  const loaded = new Map<string, Page[]>()
  const seenPages = new Map<string, PageData>()
  for (const [i, { part, id }] of wanted.entries()) {
    const data = results[i]?.data ?? held.get(id)
    if (!data) continue
    seenPages.set(id, data)
    loaded.set(part.key, [...(loaded.get(part.key) ?? []), pageOf(data)])
  }
  const next = gap ? new Map([...held, ...seenPages]) : seenPages
  // While the counts load nothing is wanted: what was here stays.
  const settled = plain || ready
  if (
    settled &&
    (now?.scope !== scope ||
      next.size !== held.size ||
      [...next].some(([id, data]) => held.get(id) !== data))
  )
    setNow({ scope, held: next })
  useEffect(() => {
    if (now) keep(now.scope, { held: now.held })
  }, [now, keep])
  useEffect(() => {
    if (asked) keep(asked.scope, { pages: asked.pages })
  }, [asked, keep])

  const seen = new Set<string>()
  const sections = parts.flatMap((part): Omit<Section, 'folded'>[] => {
    const got = loaded.get(part.key)
    // A build that just moved to another group is listed once.
    const builds = (got ?? [])
      .flatMap((p) => p.builds)
      .filter((b) => !seen.has(b.id) && seen.add(b.id))
    const more = got === undefined || got.at(-1)?.next !== undefined
    const count = more ? Math.max(part.count, builds.length + 1) : builds.length
    if (groupBy === 'day') {
      const days = groupBuilds(builds, 'day')
      return days.map((day, i) => ({
        key: day.key,
        label: day.label,
        count: day.builds.length,
        builds: day.builds,
        more: more && i === days.length - 1,
      }))
    }
    return got !== undefined && builds.length === 0 && !more
      ? []
      : [{ key: part.key, label: part.label, count, builds, more }]
  })

  const error = counts.error ?? results.find((r) => r.error)?.error ?? null
  const complete = !gap && (counted ? ready : true) && (parts.length === 0 || loaded.size > 0)
  const model: Model | undefined = complete
    ? { sections, total: ready ? counts.data.total : undefined }
    : undefined
  // The list before this one, for the same project: it stays until the one asked for is here.
  const home = JSON.stringify([workspace, project])
  const version = [scope, counts.dataUpdatedAt, ...results.map((r) => r.dataUpdatedAt)].join()
  const [last, setLast] = useState<{ home: string; scope: string; version: string; model: Model }>()
  if (model && last?.version !== version) setLast({ home, scope, version, model })
  const shown = model ?? (last?.home === home ? last.model : undefined)

  const loadMore = (sectionKeys: readonly string[]) => {
    const more = { ...pages }
    let changed = false
    for (const shownKey of sectionKeys) {
      const key = groupBy === 'day' ? '' : shownKey
      const count = wanted.filter((w) => w.part.key === key).length
      const got = loaded.get(key)?.length ?? 0
      // One page at a time: each needs the one before it.
      if (count > got || !parts.some((p) => p.key === key)) continue
      more[key] = count + 1
      changed = true
    }
    if (changed) setAsked({ scope, pages: more })
  }

  const showNear = (builds: ReadonlySet<string>) => {
    const ids = wanted.flatMap(({ id, here }) =>
      here?.builds.some((b) => builds.has(b.id)) ? [id] : [],
    )
    if (ids.length !== near.size || ids.some((id) => !near.has(id))) setNear(new Set(ids))
  }

  const surrounds = results
    .map((r): object | undefined => r.data)
    .find((data): data is Project.BuildsResponse => data !== undefined && 'gitAttention' in data)

  return {
    surrounds,
    sections: shown?.sections,
    total: shown?.total,
    unlisted:
      counted && ready
        ? counts.data.total - counts.data.groups.reduce((n, g) => n + g.count, 0)
        : 0,
    scope,
    stale: model === undefined && shown !== undefined && last?.scope !== scope,
    error,
    refetch: () => {
      if (counts.error) void counts.refetch()
      for (const r of results) if (r.error) void r.refetch()
    },
    loadMore,
    showNear,
  }
}

export namespace useBuildPages {
  export interface Options {
    workspace: string
    /** Absent for the builds of every project. */
    project: string | undefined
    filters: BuildFilters
    /** A project's list from an old link (`?before=52`): builds older than this number. */
    before: number | undefined
    groupBy: GroupBy
    order: Order
  }
  export interface Result {
    /** What a project's builds come with: the project, and whether its Git app needs attention. */
    surrounds: Pick<Project.BuildsResponse, 'project' | 'gitAttention'> | undefined
    /** The groups; undefined until the first builds are here. */
    sections: readonly Omit<Section, 'folded'>[] | undefined
    /** Every build the filters match. */
    total: number | undefined
    /** Builds in groups past the largest 100, which the server doesn't count. */
    unlisted: number
    /** What was asked for; a new value is another list. */
    scope: string
    /** The last list, shown while the one asked for loads. */
    stale: boolean
    error: Error | null
    refetch: () => void
    /** Loads the next page of these groups. */
    loadMore: (sectionKeys: readonly string[]) => void
    /** Says which builds are drawn: their pages are kept fresh. */
    showNear: (builds: ReadonlySet<string>) => void
  }
}
