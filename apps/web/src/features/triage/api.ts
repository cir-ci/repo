import type { Snapshot, Triage, TriageKind, Undo } from '@circi/api'
import { flakyReasonText } from '@circi/core'
import type { Status } from '@circi/ui'
import {
  type InfiniteData,
  infiniteQueryOptions,
  queryOptions,
  useQuery,
} from '@tanstack/react-query'
import type { NavigateOptions } from '@tanstack/react-router'

import { projectPath, workspacePath } from '#lib/api-paths.ts'
import { getJson, post } from '#lib/http.ts'
import { patchOf } from '#lib/optimistic.ts'
import { keys } from '#lib/query-keys.ts'
import type { SnoozeChoice } from '#lib/snooze.ts'
import { useChange } from '#lib/use-change.ts'

export const triageQuery = (workspace: string, project: string) =>
  queryOptions({
    queryKey: keys.triage(workspace, project),
    queryFn: () => getJson<Triage.Queue>(projectPath(workspace, project, 'triage')),
  })

/**
 * The triage of every project of a workspace the person may see: the first items, and the counts
 * over all of them.
 */
export const workspaceTriageQuery = (workspace: string) =>
  queryOptions({
    queryKey: keys.workspaceTriage(workspace, 'open'),
    queryFn: () => getJson<Triage.WorkspaceList>(workspacePath(workspace, 'triage')),
  })

/** The most the server gives at once: a live update asks again for every page that is loaded. */
const PAGE = '100'

/** One kind's items, or the snoozed ones, a page at a time (`next`, not the page's length, says whether there is more). */
export const workspaceTriageList = (workspace: string, list: TriageKind | 'snoozed') =>
  infiniteQueryOptions({
    queryKey: keys.workspaceTriage(workspace, list),
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams(
        list === 'snoozed' ? { snoozed: 'true', limit: PAGE } : { kind: list, limit: PAGE },
      )
      if (pageParam) params.set('cursor', pageParam)
      return getJson<Triage.WorkspaceList>(
        `${workspacePath(workspace, 'triage')}?${params.toString()}`,
      )
    },
    initialPageParam: '',
    getNextPageParam: (last) => last.next,
  })

export const KIND_LABEL: Record<TriageKind, string> = {
  flaky: 'Flaky',
  no_baseline: 'No baseline',
  failed: 'Failed',
}

export const KIND_STATUS: Record<TriageKind, Status> = {
  flaky: 'flaky',
  no_baseline: 'no-baseline',
  failed: 'failed',
}

export const KIND_ORDER: readonly TriageKind[] = ['flaky', 'no_baseline', 'failed']

/** The identity of an item in the queue, as a DOM id and a selection key. */
export const itemId = (item: Pick<Triage.Item, 'kind' | 'key'>) => `${item.kind}:${item.key}`

/** The identity of an item among those of every project (`web/flaky:home`). */
export const workspaceItemId = (item: Pick<Triage.Item, 'kind' | 'key' | 'project'>) =>
  `${item.project.slug}/${itemId(item)}`

/** The project and the item's own ID of a `workspaceItemId`; undefined for anything else. */
export function readWorkspaceItemId(
  id: string | undefined,
): { project: string; item: string } | undefined {
  const at = id?.indexOf('/') ?? -1
  // A project's slug has no colon: what has one before the slash is an item's own ID.
  if (!id || at < 1 || id.slice(0, at).includes(':')) return undefined
  return { project: id.slice(0, at), item: id.slice(at + 1) }
}

/** An item in the whole workspace's queue, selected. */
export const workspaceItemLink = (
  workspace: string,
  item: Triage.Item,
  find = '',
): NavigateOptions => ({
  to: '/workspaces/$workspace/triage',
  params: { workspace },
  search: { item: workspaceItemId(item), ...(find ? { q: find } : {}) },
})

/** The build page, with the item's screenshot selected (`?shot=`) when it has one. */
export const openInBuild = (
  workspace: string,
  project: string,
  item: { build: { number: number }; snapshotName: string | null },
): NavigateOptions => ({
  to: '/$workspace/$project/builds/$number',
  params: { workspace, project, number: String(item.build.number) },
  ...(item.snapshotName ? { search: { shot: item.snapshotName } } : {}),
})

/** What a find text is looked for in: the screenshot, the build, its branch and commit, the kind and the assignee. */
export const triageFields = (item: Triage.Item) => [
  item.snapshotName,
  `Build #${item.build.number}`,
  `#${item.build.number}`,
  item.build.branch,
  item.build.commitSha,
  KIND_LABEL[item.kind],
  item.assignee?.name,
]

/** An item in its project's queue, selected. */
export const triageItemLink = (
  workspace: string,
  item: Triage.Item,
  /** The find text, which the link keeps. */
  find = '',
): NavigateOptions => ({
  to: '/$workspace/$project/triage',
  params: { workspace, project: item.project.slug },
  search: { item: itemId(item), ...(find ? { q: find } : {}) },
})

export interface TriageGroup {
  kind: TriageKind
  label: string
  items: Triage.Item[]
}

/**
 * The queue's groups in display order (Flaky, No baseline, Failed), empty groups left out.
 * Snoozed items are set aside (see `snoozedItems`): they come back when the snooze ends.
 */
export function groupItems(items: readonly Triage.Item[]): TriageGroup[] {
  return KIND_ORDER.map((kind) => ({
    kind,
    label: KIND_LABEL[kind],
    items: items.filter((i) => i.kind === kind && !i.snoozed),
  })).filter((g) => g.items.length > 0)
}

const wakeAt = (i: Triage.Item) =>
  i.snoozedUntil ? new Date(i.snoozedUntil).getTime() : Number.POSITIVE_INFINITY

/** Snoozed items, soonest to wake first (those waiting for the next push last): the Snoozed group. */
export function snoozedItems(items: readonly Triage.Item[]): Triage.Item[] {
  return items.filter((i) => i.snoozed).toSorted((a, b) => wakeAt(a) - wakeAt(b))
}

/**
 * When a snoozed item wakes: "until Mon" within the week, "until Nov 23" beyond it, "until next
 * push" for a snooze with no date; undefined while the server hasn't said yet.
 */
export function wakesText(
  item: Pick<Triage.Item, 'snoozedUntil' | 'snoozeKind'>,
  now: number,
): string | undefined {
  if (item.snoozedUntil) {
    const at = new Date(item.snoozedUntil)
    const near = at.getTime() - now < 6 * 24 * 3600_000
    const options: Intl.DateTimeFormatOptions = near
      ? { weekday: 'short' }
      : { month: 'short', day: 'numeric' }
    return `until ${at.toLocaleDateString('en', options)}`
  }
  return item.snoozeKind === 'next_push' ? 'until next push' : undefined
}

/** "Snoozed until Mon": a snoozed row's second line. */
export function snoozedText(item: Pick<Triage.Item, 'snoozedUntil' | 'snoozeKind'>, now: number) {
  const wakes = wakesText(item, now)
  return wakes ? `Snoozed ${wakes}` : 'Snoozed'
}

/** The queue as one list in on-screen order, for J / K. */
export const flatten = (groups: readonly TriageGroup[]): Triage.Item[] =>
  groups.flatMap((g) => g.items)

/** A row's name for assistive tech: kind, snapshot (or build), build and branch. */
export function itemName(item: Triage.Item): string {
  const what = item.snapshotName ?? `Build #${item.build.number}`
  const where = item.snapshotName ? `build #${item.build.number}` : undefined
  return [KIND_LABEL[item.kind], what, where, item.build.branch].filter(Boolean).join(', ')
}

/** The row's title: the snapshot's name, or the failed build. */
export const itemTitle = (item: Triage.Item): string =>
  item.snapshotName ?? `Build #${item.build.number} failed`

const SPANS: [string, number][] = [
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
]

/** "3 days", "under a minute": how long the problem has waited as of `now`. */
export function waitingFor(iso: string, now: number): string {
  const seconds = Math.max(0, (now - new Date(iso).getTime()) / 1000)
  const span = SPANS.find(([, s]) => seconds >= s)
  if (!span) return 'under a minute'
  const n = Math.floor(seconds / span[1])
  return `${n} ${span[0]}${n === 1 ? '' : 's'}`
}

/** "Changed in 4 of the last 10 commits": what a flaky item's history says. */
export function changedText(history: Triage.Item['history']): string {
  const changed = history.filter((h) => h.changed).length
  return `Changed in ${changed} of the last ${history.length} commits`
}

/** The second line of a row: why the item is in the queue. */
export function itemSubtitle(item: Triage.Item): string {
  if (item.kind === 'flaky') {
    return item.reason ? flakyReasonText(item.reason) : changedText(item.history)
  }
  if (item.kind === 'no_baseline') return `First seen in build #${item.build.number}`
  return item.error ?? 'The build failed'
}

/** What the item holds up, for the pane's Blocking row. */
export function blockingText(item: Triage.Item): string {
  if (item.kind === 'failed') return 'The check on this commit is failing'
  if (item.blocking === 0) return 'Nothing'
  return item.blocking === 1
    ? '1 pull request shows it as changed'
    : `${item.blocking} pull requests show it as changed`
}

/**
 * Who is on triage and until when: "You're on triage until Mon" when it is you, otherwise "On
 * triage until Mon: Ada" ("On triage: Ada" with no end day); undefined without a rotation.
 */
export function rotationText(
  rotation: Triage.Queue['rotation'],
  userId?: string,
): string | undefined {
  const person = rotation.onTriage
  if (!person) return undefined
  const day = rotation.until
    ? new Date(rotation.until).toLocaleDateString('en', { weekday: 'short' })
    : undefined
  if (userId !== undefined && person.id === userId) {
    return `You're on triage${day ? ` until ${day}` : ''}`
  }
  return day ? `On triage until ${day}: ${person.name}` : `On triage: ${person.name}`
}

// -- Optimistic changes to the cached queue ------------------------------------------------------

type Ref = Pick<Triage.Item, 'kind' | 'key'>
/** Just the identity of an item: callers hold whole items, the server wants `kind` and `key`. */
export const refOf = (item: Ref): Ref => ({ kind: item.kind, key: item.key })
const same = (a: Ref, b: Ref) => a.kind === b.kind && a.key === b.key

export function withoutItem(queue: Triage.Queue, ref: Ref): Triage.Queue {
  return { ...queue, items: queue.items.filter((i) => !same(i, ref)) }
}

export function withAssignee(
  queue: Triage.Queue,
  ref: Ref,
  assignee: Triage.Item['assignee'],
): Triage.Queue {
  return { ...queue, items: queue.items.map((i) => (same(i, ref) ? { ...i, assignee } : i)) }
}

/** The item as asleep, until the server says when it wakes: it moves to the Snoozed group at once. */
export function withSnoozed(queue: Triage.Queue, ref: Ref, choice: SnoozeChoice): Triage.Queue {
  return {
    ...queue,
    items: queue.items.map((i) =>
      same(i, ref)
        ? {
            ...i,
            snoozed: true,
            snoozeKind: choice.kind,
            snoozedUntil: choice.kind === 'date' ? choice.date : null,
          }
        : i,
    ),
  }
}

/** The item as awake again: it moves from the Snoozed group back into the queue at once. */
export function withUnsnoozed(queue: Triage.Queue, ref: Ref): Triage.Queue {
  return {
    ...queue,
    items: queue.items.map((i) =>
      same(i, ref) ? { ...i, snoozed: false, snoozeKind: null, snoozedUntil: null } : i,
    ),
  }
}

/** What the server is sent for a snooze: the menu's choice as the route's body. */
export function snoozeBody(
  ref: Ref,
  choice: SnoozeChoice,
): Ref & ({ choice: 'next_push' | 'tomorrow' | 'next_week' } | { choice: 'date'; date: string }) {
  return choice.kind === 'date'
    ? { ...ref, choice: 'date', date: choice.date }
    : { ...ref, choice: choice.kind }
}

/** The same changes in the workspace's lists, whose items are of several projects. */
type Target = Triage.Item
const isTarget = (item: Triage.Item, target: Target) =>
  item.project.slug === target.project.slug && same(item, target)

const add = (n: number, by: number) => Math.max(0, n + by)

/** One change to a workspace list: its items, and how the counts go with it. */
function withList(
  list: Triage.WorkspaceList,
  target: Target,
  /** What it becomes in this list; null takes it out. */
  next: Triage.Item | null,
  counted: { open: number; snoozed: number },
): Triage.WorkspaceList {
  const { open, snoozed, projects } = list.counts
  return {
    ...list,
    items: list.items.flatMap((i) => (isTarget(i, target) ? (next ? [next] : []) : [i])),
    counts: {
      open: {
        ...open,
        [target.kind]: add(open[target.kind], counted.open),
        total: add(open.total, counted.open),
      },
      snoozed: add(snoozed, counted.snoozed),
      // oxlint-disable-next-line oxc/no-map-spread -- the cached list must stay as it is
      projects: projects.map((p) =>
        p.slug === target.project.slug ? { ...p, open: add(p.open, counted.open) } : p,
      ),
    },
  }
}

const asleep = (item: Triage.Item, choice: SnoozeChoice): Triage.Item => ({
  ...item,
  snoozed: true,
  snoozeKind: choice.kind,
  snoozedUntil: choice.kind === 'date' ? choice.date : null,
})
const awake = (item: Triage.Item): Triage.Item => ({
  ...item,
  snoozed: false,
  snoozeKind: null,
  snoozedUntil: null,
})

type ListChange = { assignee: Triage.Item['assignee'] } | { choice: SnoozeChoice } | 'wake' | 'gone'

/**
 * A workspace list after a change to one item. `which` is the list: an item that falls asleep
 * leaves the lists of what waits and joins the snoozed ones, and the other way round.
 */
export function withChange(
  list: Triage.WorkspaceList,
  which: TriageKind | 'open' | 'snoozed',
  target: Triage.Item,
  change: ListChange,
): Triage.WorkspaceList {
  const has = list.items.some((i) => isTarget(i, target))
  const joined = (item: Triage.Item): Triage.WorkspaceList =>
    has ? list : { ...list, items: [...list.items, item] }
  if (change === 'gone')
    return withList(
      list,
      target,
      null,
      target.snoozed ? { open: 0, snoozed: -1 } : { open: -1, snoozed: 0 },
    )
  if (change === 'wake')
    return which === 'snoozed'
      ? withList(list, target, null, { open: 1, snoozed: -1 })
      : withList(
          which === 'open' || which === target.kind ? joined(awake(target)) : list,
          target,
          awake(target),
          { open: 1, snoozed: -1 },
        )
  if ('choice' in change)
    return which === 'snoozed'
      ? withList(joined(asleep(target, change.choice)), target, asleep(target, change.choice), {
          open: -1,
          snoozed: 1,
        })
      : withList(list, target, null, { open: -1, snoozed: 1 })
  return {
    ...list,
    items: list.items.map((i) => (isTarget(i, target) ? { ...i, assignee: change.assignee } : i)),
  }
}

/** The workspace's cached lists with the change: the first answer, each kind's pages, the snoozed ones. */
const workspacePatches = (workspace: string, target: Triage.Item, change: ListChange) => [
  patchOf<Triage.WorkspaceList>(keys.workspaceTriage(workspace, 'open'), (list) =>
    withChange(list, 'open', target, change),
  ),
  ...([...KIND_ORDER, 'snoozed'] as const).map((which) =>
    patchOf<InfiniteData<Triage.WorkspaceList>>(keys.workspaceTriage(workspace, which), (data) => ({
      ...data,
      pages: data.pages.map((page, i) => {
        // An item joins the last page only; it leaves whichever has it.
        const joins =
          (change === 'wake' && which !== 'snoozed') ||
          (typeof change === 'object' && 'choice' in change && which === 'snoozed')
        return joins && i < data.pages.length - 1 ? page : withChange(page, which, target, change)
      }),
    })),
  ),
]

// -- The screenshot ------------------------------------------------------------------------------

/**
 * A snapshot's recent builds on the default branch, newest first. `build` anchors the list on the
 * triage item's own build, so its frame is always there; without it the list starts at the newest.
 */
export const snapshotHistoryQuery = (
  workspace: string,
  project: string,
  name: string,
  build?: number,
  limit: number = 5,
) =>
  queryOptions({
    queryKey: keys.snapshotHistory(workspace, project, name, build ?? `last-${limit}`),
    queryFn: () =>
      getJson<Snapshot.History>(
        `${projectPath(workspace, project, 'snapshots', name, 'history')}?limit=${limit}${build ? `&build=${build}` : ''}`,
      ),
  })

/** The item's screenshot in its own build, for the preview. */
export function useItemImage(workspace: string, project: string, item: Triage.Item | undefined) {
  const name = item?.snapshotName ?? undefined
  const history = useQuery({
    ...snapshotHistoryQuery(workspace, project, name ?? '', item?.build.number ?? 0),
    enabled: name !== undefined,
  })
  const image =
    history.data?.default.find((e) => e.build.number === item?.build.number)?.image ?? null
  return {
    image,
    loading: name !== undefined && history.isPending,
    error: history.error,
    retry: () => void history.refetch(),
  }
}

// -- Changes -------------------------------------------------------------------------------------

/**
 * A change to one item of any project of the workspace: its queue and the workspace's lists show it
 * at once (`apply`, `inLists`), the toast says `message` and, when the server can take it back,
 * offers Undo.
 */
function useTriageChange<V extends { ref: Triage.Item }, R extends object>(
  workspace: string,
  message: (vars: V) => string,
  apply: (queue: Triage.Queue, vars: V) => Triage.Queue,
  inLists: (vars: V) => ListChange,
  send: (vars: V, project: string) => Promise<R & { undo?: Undo.Token | null }>,
) {
  return useChange({
    what: 'update the item',
    send: (vars: V) => send(vars, vars.ref.project.slug),
    patches: (vars: V) => [
      patchOf<Triage.Queue>(keys.triage(workspace, vars.ref.project.slug), (queue) =>
        apply(queue, vars),
      ),
      ...workspacePatches(workspace, vars.ref, inLists(vars)),
    ],
    refresh: ({ ref }) => [
      keys.triage(workspace, ref.project.slug),
      keys.workspaceTriage(workspace),
      keys.sidebar(),
    ],
    said: (answer, vars) => ({
      message: message(vars),
      undo: answer.undo ?? null,
      scope: { workspace, project: vars.ref.project.slug },
    }),
    // Assigning and dismissing one item must arrive in that order; other items don't wait.
    queue: ({ ref }) => `triage:${workspace}/${ref.project.slug}/${itemId(ref)}`,
  })
}

export function useAssignTriage(workspace: string) {
  return useTriageChange(
    workspace,
    // Only ever yourself: the page has no way to assign someone else.
    (v: { ref: Triage.Item; assignee: Triage.Item['assignee'] }) =>
      v.assignee ? 'Assigned to you' : 'Unassigned',
    (queue, v) => withAssignee(queue, v.ref, v.assignee),
    (v) => ({ assignee: v.assignee }),
    (v, project) =>
      post<Triage.ItemState>(projectPath(workspace, project, 'triage', 'assign'), {
        ...refOf(v.ref),
        assigneeId: v.assignee?.id ?? null,
      }),
  )
}

export function useSnoozeTriage(workspace: string) {
  return useTriageChange(
    workspace,
    () => 'Snoozed',
    (queue, v: { ref: Triage.Item; choice: SnoozeChoice }) => withSnoozed(queue, v.ref, v.choice),
    (v) => ({ choice: v.choice }),
    (v, project) =>
      post<Triage.ItemState>(
        projectPath(workspace, project, 'triage', 'snooze'),
        snoozeBody(refOf(v.ref), v.choice),
      ),
  )
}

export function useUnsnoozeTriage(workspace: string) {
  return useTriageChange(
    workspace,
    () => 'Unsnoozed',
    (queue, v: { ref: Triage.Item }) => withUnsnoozed(queue, v.ref),
    () => 'wake',
    (v, project) =>
      post<Triage.ItemState>(projectPath(workspace, project, 'triage', 'unsnooze'), refOf(v.ref)),
  )
}

export function useDismissTriage(workspace: string) {
  return useTriageChange(
    workspace,
    () => 'Dismissed',
    (queue, v: { ref: Triage.Item }) => withoutItem(queue, v.ref),
    () => 'gone',
    (v, project) =>
      post<Triage.ItemState>(projectPath(workspace, project, 'triage', 'dismiss'), refOf(v.ref)),
  )
}

/**
 * Whether to offer a comparison again: for a failed build, unless the server says it can't be (its
 * upload never finished). An older server doesn't say.
 */
export const canRerun = (item: Triage.Item): boolean =>
  item.kind === 'failed' && !('canRerun' in item && item.canRerun === false)

/**
 * Compares a failed build again: it leaves the queue at once, and comes back if the server says
 * no. It has no Undo: the new comparison can't be taken back.
 */
export function useRerunTriage(workspace: string) {
  return useTriageChange(
    workspace,
    () => 'Comparing again',
    (queue, v: { ref: Triage.Item }) => withoutItem(queue, v.ref),
    () => 'gone',
    (v, project) =>
      post<Triage.Rerun>(projectPath(workspace, project, 'triage', 'rerun'), {
        number: v.ref.build.number,
      }),
  )
}
