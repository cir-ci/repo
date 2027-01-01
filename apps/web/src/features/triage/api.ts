import type { Snapshot, Triage, TriageKind, Undo } from '@circi/api'
import { flakyReasonText } from '@circi/core'
import { infiniteQueryOptions, queryOptions, useQuery } from '@tanstack/react-query'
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

export const KIND_ORDER: readonly TriageKind[] = ['flaky', 'no_baseline', 'failed']

/** The identity of an item in the queue, as a DOM id and a selection key. */
export const itemId = (item: Pick<Triage.Item, 'kind' | 'key'>) => `${item.kind}:${item.key}`

/** An item in its project's queue, selected. */
export const triageItemLink = (workspace: string, item: Triage.Item): NavigateOptions => ({
  to: '/$workspace/$project/triage',
  params: { workspace, project: item.project.slug },
  search: { item: itemId(item) },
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
  return { image, loading: name !== undefined && history.isPending }
}

// -- Changes -------------------------------------------------------------------------------------

/**
 * A change to one item: the queue shows it at once (`apply`), the toast says `message` and, when
 * the server can take it back, offers Undo.
 */
function useTriageChange<V extends { ref: Ref }, R extends object>(
  workspace: string,
  project: string,
  message: (vars: V) => string,
  apply: (queue: Triage.Queue, vars: V) => Triage.Queue,
  send: (vars: V) => Promise<R & { undo?: Undo.Token | null }>,
) {
  return useChange({
    what: 'update the item',
    send,
    patches: (vars: V) => [
      patchOf<Triage.Queue>(keys.triage(workspace, project), (queue) => apply(queue, vars)),
    ],
    refresh: () => [
      keys.triage(workspace, project),
      keys.workspaceTriage(workspace),
      keys.sidebar(),
    ],
    said: (answer, vars) => ({
      message: message(vars),
      undo: answer.undo ?? null,
      scope: { workspace, project },
    }),
    // Assigning and dismissing one item must arrive in that order; other items don't wait.
    queue: ({ ref }) => `triage:${workspace}/${project}/${itemId(ref)}`,
  })
}

export function useAssignTriage(workspace: string, project: string) {
  return useTriageChange(
    workspace,
    project,
    // Only ever yourself: the page has no way to assign someone else.
    (v: { ref: Ref; assignee: Triage.Item['assignee'] }) =>
      v.assignee ? 'Assigned to you' : 'Unassigned',
    (queue, v) => withAssignee(queue, v.ref, v.assignee),
    (v) =>
      post<Triage.ItemState>(projectPath(workspace, project, 'triage', 'assign'), {
        ...refOf(v.ref),
        assigneeId: v.assignee?.id ?? null,
      }),
  )
}

export function useSnoozeTriage(workspace: string, project: string) {
  return useTriageChange(
    workspace,
    project,
    () => 'Snoozed',
    (queue, v: { ref: Ref; choice: SnoozeChoice }) => withSnoozed(queue, v.ref, v.choice),
    (v) =>
      post<Triage.ItemState>(
        projectPath(workspace, project, 'triage', 'snooze'),
        snoozeBody(refOf(v.ref), v.choice),
      ),
  )
}

export function useUnsnoozeTriage(workspace: string, project: string) {
  return useTriageChange(
    workspace,
    project,
    () => 'Unsnoozed',
    (queue, v: { ref: Ref }) => withUnsnoozed(queue, v.ref),
    (v) =>
      post<Triage.ItemState>(projectPath(workspace, project, 'triage', 'unsnooze'), refOf(v.ref)),
  )
}

export function useDismissTriage(workspace: string, project: string) {
  return useTriageChange(
    workspace,
    project,
    () => 'Dismissed',
    (queue, v: { ref: Ref }) => withoutItem(queue, v.ref),
    (v) =>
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
export function useRerunTriage(workspace: string, project: string) {
  return useTriageChange(
    workspace,
    project,
    () => 'Comparing again',
    (queue, v: { ref: Ref; number: number }) => withoutItem(queue, v.ref),
    (v) =>
      post<Triage.Rerun>(projectPath(workspace, project, 'triage', 'rerun'), { number: v.number }),
  )
}
