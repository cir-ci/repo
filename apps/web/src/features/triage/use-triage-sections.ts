import type { Triage, TriageKind } from '@circi/api'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'

import { findIn } from '#lib/find.ts'
import { keys } from '#lib/query-keys.ts'
import { useDrawerPrefs } from '#lib/stores/drawer-store.ts'

import {
  KIND_LABEL,
  itemId,
  KIND_ORDER,
  snoozedItems,
  triageFields,
  triageQuery,
  workspaceItemId,
  workspaceTriageList,
  workspaceTriageQuery,
} from './api.ts'

/** The ID a section is folded under. */
export const sectionKey = (id: TriageKind | 'snoozed') => `triage-${id}`

const NOT_ASKED: ReadonlySet<TriageKind> = new Set()

/**
 * What waits in Triage as the next design lists it: a whole workspace's, or one project's. The
 * drawer and the page both read it, so the keys go where the eye does: `walk` is what J and K
 * visit, without the rows of a folded section.
 *
 * A project's queue comes whole. A workspace's comes with its first items and the counts; a kind
 * that has more gets its own list once it is asked for (`asked`, by the drawer), or at once when
 * none of it came. What is snoozed loads when its section opens.
 */
export function useTriageSections({
  workspace,
  project,
  find,
  asked = NOT_ASKED,
  keep,
}: useTriageSections.Options): useTriageSections.Result {
  const queryClient = useQueryClient()
  const folded = useDrawerPrefs().sections
  const isOpen = (id: TriageKind | 'snoozed') => folded[sectionKey(id)] ?? id !== 'snoozed'

  const everyone = project === undefined
  const getId = everyone ? workspaceItemId : itemId
  const whole = useQuery({ ...workspaceTriageQuery(workspace), enabled: workspace !== '' })
  const one = useQuery({
    ...triageQuery(workspace, project ?? ''),
    enabled: !everyone && workspace !== '',
  })
  const counts = whole.data?.counts
  const first = whole.data?.items ?? []
  const own = (kind: TriageKind) => {
    const came = first.filter((i) => i.kind === kind)
    const count = counts?.open[kind] ?? 0
    return { came, count, whole: came.length >= count }
  }
  const has = (list: TriageKind | 'snoozed') =>
    queryClient.getQueryData(keys.workspaceTriage(workspace, list)) !== undefined
  const wants = (kind: TriageKind) => {
    const { came, whole: all } = own(kind)
    return everyone && !all && isOpen(kind) && (came.length === 0 || asked.has(kind) || has(kind))
  }
  const lists = {
    flaky: useInfiniteQuery({
      ...workspaceTriageList(workspace, 'flaky'),
      enabled: wants('flaky'),
    }),
    no_baseline: useInfiniteQuery({
      ...workspaceTriageList(workspace, 'no_baseline'),
      enabled: wants('no_baseline'),
    }),
    failed: useInfiniteQuery({
      ...workspaceTriageList(workspace, 'failed'),
      enabled: wants('failed'),
    }),
    snoozed: useInfiniteQuery({
      ...workspaceTriageList(workspace, 'snoozed'),
      enabled: everyone && (counts?.snoozed ?? 0) > 0 && isOpen('snoozed'),
    }),
  }

  const section = (id: TriageKind | 'snoozed'): useTriageSections.Section => {
    const label = id === 'snoozed' ? 'Snoozed' : KIND_LABEL[id]
    const startsOpen = id !== 'snoozed'
    if (!everyone) {
      const queue = one.data?.items ?? []
      const items =
        id === 'snoozed' ? snoozedItems(queue) : queue.filter((i) => i.kind === id && !i.snoozed)
      return { id, label, startsOpen, items, count: items.length, list: undefined, more: undefined }
    }
    const list = lists[id]
    const pages = list.data?.pages.flatMap((p) => p.items)
    const more = {
      fetchNextPage: list.fetchNextPage,
      loading: list.isFetchingNextPage,
      failed: list.isError,
    }
    if (id === 'snoozed')
      return {
        id,
        label,
        startsOpen,
        items: pages ?? [],
        count: counts?.snoozed ?? 0,
        list,
        more: list.hasNextPage ? more : undefined,
      }
    const { came, count, whole: all } = own(id)
    if (all) return { id, label, startsOpen, items: came, count, list: undefined, more: undefined }
    if (!pages && came.length > 0)
      return {
        id,
        label,
        startsOpen,
        items: came,
        count,
        list: undefined,
        more: {
          fetchNextPage: list.isError ? list.refetch : undefined,
          loading: list.isFetching,
          failed: list.isError,
        },
      }
    return {
      id,
      label,
      startsOpen,
      items: pages ?? [],
      count,
      list,
      more: list.hasNextPage ? more : undefined,
    }
  }

  const all = [...KIND_ORDER, 'snoozed' as const].map(section).filter((s) => s.count > 0)
  const sections = find
    ? all
        .map((s) => {
          const items = findIn(s.items, find, triageFields)
          return { ...s, items, count: items.length }
        })
        .filter((s) => s.count > 0 || s.more !== undefined)
    : all
  const query = everyone ? whole : one
  return {
    query,
    settled: !query.isError && (query.isFetchedAfterMount || !query.isFetching),
    sections,
    walk: sections.flatMap((s) =>
      isOpen(s.id) ? s.items : s.items.filter((i) => getId(i) === keep),
    ),
    loaded: all.flatMap((s) => s.items),
    total: all.reduce((n, s) => n + s.count, 0),
    projects: counts?.projects ?? [],
  }
}

export namespace useTriageSections {
  export interface Options {
    /** Its slug; empty while it isn't known. */
    workspace: string
    /** One project's queue; the whole workspace's without it. */
    project: string | undefined
    find: string
    /** The kinds whose whole list the person asked for. */
    asked?: ReadonlySet<TriageKind>
    /** The selected item, which stays in `walk` when its section is folded. */
    keep?: string | undefined
  }
  export interface Section {
    id: TriageKind | 'snoozed'
    label: string
    startsOpen: boolean
    items: readonly Triage.Item[]
    /** How many there are, loaded or not. */
    count: number
    /** The section's own request, when its rows wait for one. */
    list: ReturnType<typeof useInfiniteQuery<Triage.WorkspaceList>> | undefined
    /** There is more to load; `fetchNextPage` is missing when it takes asking for the kind. */
    more:
      | { fetchNextPage: (() => Promise<unknown>) | undefined; loading: boolean; failed: boolean }
      | undefined
  }
  export interface Result {
    query:
      | ReturnType<typeof useQuery<Triage.WorkspaceList>>
      | ReturnType<typeof useQuery<Triage.Queue>>
    /** The server confirmed the answer: an old one doesn't get to say that nothing waits. */
    settled: boolean
    sections: Section[]
    walk: Triage.Item[]
    /** Every item that is loaded, folded and not found ones too. */
    loaded: Triage.Item[]
    /** How many there are without the find text. */
    total: number
    /** The projects where something waits. */
    projects: Triage.WorkspaceList['counts']['projects']
  }
}
