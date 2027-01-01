import {
  canRerun,
  FLAKY_WINDOW,
  lastCommits,
  rotationFor,
  rotationHandover,
  type FlakyReason,
} from '@circi/core'
import {
  aliasedTable,
  and,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  notExists,
  or,
  type SQL,
  sql,
} from 'drizzle-orm'

import {
  builds,
  projects,
  screenshotDiffs,
  snapshotReviews,
  type SnoozeKind,
  type TriageKind,
  triageItems,
  triageProblems,
  user,
} from '#schema/index.ts'
import { buildTitleSql } from '#shared/build-title.ts'
import { projectVisibleTo } from '#shared/project-visibility.ts'
import type { SessionMethod } from '#shared/session-method.ts'
import type { Database } from '#src/client.ts'
import { assertFound } from '#src/errors.ts'
import type { Build, Project } from '#src/types.ts'

import { flakyVerdictsFor, type FlakyHistoryBuild } from './flaky.ts'
import { getTriageRotation } from './triage-rotation.ts'
import { visibleProject, visibleWorkspace } from './workspace-builds.ts'

/**
 * A project's triage queue: the problems on its default branch that nobody has dealt with.
 * They are derived from builds each time (nothing is stored until someone acts on one):
 *
 *   flaky        a screenshot that keeps coming back to an earlier image on the default branch, or
 *                differs across runs of one commit (`flakyScreenshots` in `@circi/core`, loaded once
 *                by `flakyVerdictsFor`); the build is the latest one where it changed
 *   no_baseline  a screenshot whose only default-branch builds had no baseline to compare with
 *   failed       a default-branch build that ended in error and has not been followed by one that
 *                completed
 *
 * Integration problems (a git connection that needs attention) are not queue items: they belong
 * to the workspace, which has its own banner and the Inbox, not to one project's triage.
 */

export namespace listTriage {
  export interface Item {
    kind: TriageKind
    /** What identifies the problem within its kind: the snapshot name, or `build:<number>`. */
    key: string
    /** The screenshot it is about; null for a failed build. */
    snapshotName: string | null
    project: { slug: string; name: string }
    build: {
      number: number
      /** What the build is called; null when its pull request and commit said nothing. */
      title: string | null
      branch: string | null
      commitSha: string
      status: Build['status']
      createdAt: Date
    }
    /** `auto`: put there by the on-triage setting, not by a person. */
    assignee: { id: string; name: string; image: string | null; auto: boolean } | null
    /** When a timed snooze ends; null when not snoozed or snoozed until the next push. */
    snoozedUntil: Date | null
    snoozeKind: SnoozeKind | null
    /** Whether the item is snoozed right now (and so belongs under Snoozed, not in the queue). */
    snoozed: boolean
    /**
     * A flaky item's last default-branch commits, oldest first (a commit's reruns are one entry,
     * numbered by its latest build), and whether it changed in each.
     */
    history: { number: number; changed: boolean }[]
    /** Why a flaky item is flaky, with the evidence; null for the other kinds. */
    reason: FlakyReason | null
    /** Why a failed build ended in error; null otherwise. */
    error: string | null
    /** Whether a failed build can be compared again; false when its upload never finished, and for the other kinds. */
    canRerun: boolean
    /** Pull requests whose latest build shows a flaky screenshot as changed, review pending. */
    blocking: number
  }

  export interface Queue {
    items: listTriage.Item[]
    rotation: {
      members: { id: string; name: string; image: string | null }[]
      /** Who is on triage this week; null without a rotation. */
      onTriage: { id: string; name: string; image: string | null } | null
      /** When the turn passes to the next person; null without a rotation. */
      until: Date | null
    }
  }
}

const KIND_ORDER: Record<TriageKind, number> = { flaky: 0, no_baseline: 1, failed: 2 }

type BuildRef = listTriage.Item['build']

/**
 * For each name, the window's commits (oldest first; reruns of a commit are one entry numbered by
 * its latest build) and whether it changed in each. From the history `flakyVerdictsFor` already
 * loaded, so no further query.
 */
function flakyHistory(
  window: readonly FlakyHistoryBuild[],
  names: readonly string[],
): Map<string, { number: number; changed: boolean }[]> {
  const commits = lastCommits(window, FLAKY_WINDOW)
  return new Map(
    names.map((name) => [
      name,
      commits.map((c) => ({
        number: Math.max(...c.runs.map((r) => r.number)),
        changed: c.runs.some((r) => r.shots.get(name)?.changed === true),
      })),
    ]),
  )
}

/** The latest default-branch build in the window where the name changed. */
function latestChange(window: readonly FlakyHistoryBuild[], name: string) {
  return window.findLast((b) => b.shots.get(name)?.changed === true)
}

/** Identifies a screenshot or an item across projects. */
const keyOf = (...parts: string[]) => parts.join('\u0000')

/**
 * For each project's flaky names (`keyOf(projectId, name)`), how many pull requests show it as
 * changed in their latest build, still pending.
 */
async function flakyBlocking(
  db: Database,
  flaky: readonly { projectId: string; name: string }[],
): Promise<Map<string, number>> {
  const result = new Map<string, number>()
  if (flaky.length === 0) return result
  const newer = aliasedTable(builds, 'newer')
  const rows = await db
    .selectDistinct({
      projectId: builds.projectId,
      name: screenshotDiffs.name,
      pr: builds.prNumber,
    })
    .from(screenshotDiffs)
    .innerJoin(builds, eq(builds.id, screenshotDiffs.buildId))
    .where(
      and(
        inArray(builds.projectId, [...new Set(flaky.map((f) => f.projectId))]),
        isNotNull(builds.prNumber),
        eq(builds.status, 'complete'),
        eq(builds.reviewStatus, 'pending'),
        eq(screenshotDiffs.status, 'changed'),
        inArray(screenshotDiffs.name, [...new Set(flaky.map((f) => f.name))]),
        notExists(
          db
            .select({ one: sql`1` })
            .from(newer)
            .where(
              and(
                eq(newer.projectId, builds.projectId),
                eq(newer.prNumber, builds.prNumber),
                gt(newer.number, builds.number),
              ),
            ),
        ),
      ),
    )
  for (const r of rows) {
    const key = keyOf(r.projectId, r.name)
    result.set(key, (result.get(key) ?? 0) + 1)
  }
  return result
}

const buildRef = {
  number: builds.number,
  title: buildTitleSql,
  branch: builds.branch,
  commitSha: builds.commitSha,
  status: builds.status,
  createdAt: builds.createdAt,
}

/**
 * No baseline: a screenshot added on a default-branch build that had nothing to compare with, and
 * never seen again by a later completed default-branch build (which would have compared it).
 * The newest such build per project and name; with `names`, only of those.
 */
async function orphanProblems(
  db: Database,
  projectIds: readonly string[],
  names?: readonly string[],
) {
  const later = aliasedTable(builds, 'later')
  const laterDiff = aliasedTable(screenshotDiffs, 'later_diff')
  return db
    .selectDistinctOn([builds.projectId, screenshotDiffs.name], {
      projectId: builds.projectId,
      name: screenshotDiffs.name,
      build: buildRef,
    })
    .from(screenshotDiffs)
    .innerJoin(builds, eq(builds.id, screenshotDiffs.buildId))
    .innerJoin(projects, eq(projects.id, builds.projectId))
    .leftJoin(
      snapshotReviews,
      and(
        eq(snapshotReviews.buildId, screenshotDiffs.buildId),
        eq(snapshotReviews.snapshotName, screenshotDiffs.name),
        isNull(snapshotReviews.supersededAt),
      ),
    )
    .where(
      and(
        inArray(builds.projectId, [...projectIds]),
        names ? inArray(screenshotDiffs.name, [...names]) : undefined,
        eq(builds.branch, projects.defaultBranch),
        eq(builds.status, 'complete'),
        eq(builds.baselineSource, 'none'),
        eq(screenshotDiffs.status, 'added'),
        // Not already a baseline: the same rule as `listBaselines` (a snapshot approved on its
        // own, or undecided in a build that was approved or had no changes and was not rejected).
        or(
          eq(snapshotReviews.decision, 'rejected'),
          and(
            isNull(snapshotReviews.decision),
            ne(builds.reviewStatus, 'approved'),
            or(
              isNull(builds.conclusion),
              ne(builds.conclusion, 'no_changes'),
              eq(builds.reviewStatus, 'rejected'),
            ),
          ),
        ),
        notExists(
          db
            .select({ one: sql`1` })
            .from(laterDiff)
            .innerJoin(later, eq(later.id, laterDiff.buildId))
            .where(
              and(
                eq(later.projectId, builds.projectId),
                eq(later.branch, builds.branch),
                eq(later.status, 'complete'),
                gt(later.number, builds.number),
                eq(laterDiff.name, screenshotDiffs.name),
              ),
            ),
        ),
      ),
    )
    .orderBy(builds.projectId, screenshotDiffs.name, desc(builds.number))
}

/** Failed: errored default-branch builds with no completed build after them, newest first. */
async function failedProblems(db: Database, projectIds: readonly string[]) {
  const later = aliasedTable(builds, 'later')
  return db
    .select({
      projectId: builds.projectId,
      build: buildRef,
      error: builds.errorMessage,
      finalizedAt: builds.finalizedAt,
    })
    .from(builds)
    .innerJoin(projects, eq(projects.id, builds.projectId))
    .where(
      and(
        inArray(builds.projectId, [...projectIds]),
        eq(builds.branch, projects.defaultBranch),
        eq(builds.status, 'error'),
        notExists(
          db
            .select({ one: sql`1` })
            .from(later)
            .where(
              and(
                eq(later.projectId, builds.projectId),
                eq(later.branch, builds.branch),
                eq(later.status, 'complete'),
                gt(later.number, builds.number),
              ),
            ),
        ),
      ),
    )
    .orderBy(desc(builds.number))
}

/**
 * The (kind, key) of every problem in a project's queue, computed from its builds: what
 * `refreshTriageProblems` stores in `triage_problems`. The same three rules `listTriage` shows.
 */
export async function findTriageProblems(
  db: Database,
  project: Pick<Project, 'id' | 'defaultBranch' | 'flakyAfterChanges'>,
): Promise<{ kind: TriageKind; key: string }[]> {
  const { flaky } = (await flakyVerdictsFor(db, [project])).get(project.id) ?? { flaky: [] }
  const orphans = await orphanProblems(db, [project.id])
  const failed = await failedProblems(db, [project.id])
  return [
    ...flaky.map((f) => ({ kind: 'flaky' as const, key: f.name })),
    ...orphans.map((o) => ({ kind: 'no_baseline' as const, key: o.name })),
    ...failed.map((b) => ({ kind: 'failed' as const, key: `build:${b.build.number}` })),
  ]
}

type QueueProject = Pick<Project, 'id' | 'slug' | 'name' | 'defaultBranch' | 'flakyAfterChanges'>

/** Names one item across projects. */
interface ItemRef {
  projectId: string
  kind: TriageKind
  key: string
}

/**
 * The items of these projects' queues, in no particular order: the problems found in their builds,
 * with what people did about them. Dismissed items are left out, snoozed ones marked. With `only`,
 * just those items are looked up. However many projects and items there are, the number of queries
 * is the same.
 */
async function loadItems(
  db: Database,
  projectList: readonly QueueProject[],
  now: Date,
  only?: readonly ItemRef[],
): Promise<{ projectId: string; item: listTriage.Item }[]> {
  const ids = projectList.map((p) => p.id)
  const keysOf = (kind: TriageKind) => only?.filter((o) => o.kind === kind).map((o) => o.key)
  const wants = (kind: TriageKind) => keysOf(kind)?.length !== 0
  const wanted = only && new Set(only.map((o) => keyOf(o.projectId, o.kind, o.key)))

  const found: {
    projectId: string
    kind: TriageKind
    key: string
    snapshotName: string | null
    build: BuildRef
    history?: listTriage.Item['history']
    reason?: FlakyReason
    error?: string | null
    canRerun?: boolean
  }[] = []

  // Flaky: one bounded history per project, the one rule; the latest build in which each name changed.
  const verdicts = await flakyVerdictsFor(
    db,
    only
      ? projectList.filter((p) => only.some((o) => o.kind === 'flaky' && o.projectId === p.id))
      : projectList,
  )
  for (const project of projectList) {
    const { builds: window, flaky } = verdicts.get(project.id) ?? { builds: [], flaky: [] }
    const history = flakyHistory(
      window,
      flaky.map((f) => f.name),
    )
    for (const f of flaky) {
      const latest = latestChange(window, f.name) ?? window.at(-1)
      if (!latest) continue
      found.push({
        projectId: project.id,
        kind: 'flaky',
        key: f.name,
        snapshotName: f.name,
        build: {
          number: latest.number,
          title: latest.title,
          branch: project.defaultBranch,
          commitSha: latest.commitSha,
          status: 'complete',
          createdAt: latest.createdAt,
        },
        history: history.get(f.name) ?? [],
        reason: f.why,
      })
    }
  }

  // No baseline: see `orphanProblems`.
  for (const r of wants('no_baseline')
    ? await orphanProblems(db, ids, keysOf('no_baseline'))
    : []) {
    found.push({
      projectId: r.projectId,
      kind: 'no_baseline',
      key: r.name,
      snapshotName: r.name,
      build: r.build,
    })
  }

  // Failed: see `failedProblems`.
  for (const { projectId, build, error, finalizedAt } of wants('failed')
    ? await failedProblems(db, ids)
    : []) {
    found.push({
      projectId,
      kind: 'failed',
      key: `build:${build.number}`,
      snapshotName: null,
      build,
      error,
      canRerun: canRerun({ status: build.status, finalizedAt }),
    })
  }

  const shown = wanted ? found.filter((f) => wanted.has(keyOf(f.projectId, f.kind, f.key))) : found
  if (shown.length === 0) return []
  const blocking = await flakyBlocking(
    db,
    shown.flatMap((f) => (f.kind === 'flaky' ? [{ projectId: f.projectId, name: f.key }] : [])),
  )

  // What people did about them.
  const states = await db
    .select({
      item: triageItems,
      snoozed: snoozedSql(now),
      assignee: { id: user.id, name: user.name, image: user.image },
    })
    .from(triageItems)
    .innerJoin(projects, eq(projects.id, triageItems.projectId))
    .leftJoin(user, eq(user.id, triageItems.assigneeId))
    .where(
      and(
        inArray(triageItems.projectId, ids),
        only ? inArray(triageItems.key, [...new Set(only.map((o) => o.key))]) : undefined,
      ),
    )
  const stateOf = new Map(states.map((s) => [keyOf(s.item.projectId, s.item.kind, s.item.key), s]))
  const refs = new Map(projectList.map((p) => [p.id, { slug: p.slug, name: p.name }]))

  return shown.flatMap((f) => {
    const s = stateOf.get(keyOf(f.projectId, f.kind, f.key))
    const project = refs.get(f.projectId)
    if (!project || s?.item.dismissedAt) return []
    const snoozed = s?.snoozed ?? false
    return [
      {
        projectId: f.projectId,
        item: {
          kind: f.kind,
          key: f.key,
          snapshotName: f.snapshotName,
          project,
          build: f.build,
          assignee: s?.assignee?.id
            ? {
                id: s.assignee.id,
                name: s.assignee.name,
                image: s.assignee.image,
                auto: s.item.assignmentSource === 'auto',
              }
            : null,
          snoozedUntil: snoozed ? (s?.item.snoozedUntil ?? null) : null,
          snoozeKind: snoozed ? (s?.item.snoozeKind ?? null) : null,
          snoozed,
          history: f.history ?? [],
          reason: f.reason ?? null,
          error: f.error ?? null,
          canRerun: f.canRerun ?? false,
          blocking: blocking.get(keyOf(f.projectId, f.key)) ?? 0,
        },
      },
    ]
  })
}

/**
 * SQL: a `triage_items` row is snoozed at `now`. A timed snooze lasts until its time, one "until
 * next push" until the project's default branch has a newer build. For a query that joins `projects`.
 */
function snoozedSql(now: Date) {
  return sql<boolean>`(${triageItems.snoozeKind} is not null
    and case when ${triageItems.snoozedUntil} is not null
          then ${triageItems.snoozedUntil} > ${now.toISOString()}::timestamptz
          else coalesce((select max(${builds.number}) from ${builds}
                          where ${builds.projectId} = ${projects.id}
                            and ${builds.branch} = ${projects.defaultBranch}), 0)
                 <= coalesce(${triageItems.snoozedAfterBuild}, 0) end)`
}

/** Dismissed items are left out; snoozed ones are included and marked. Newest problems first. */
export async function listTriage(
  db: Database,
  input: { projectId: string; now: Date },
): Promise<listTriage.Queue> {
  const [project] = await db.select().from(projects).where(eq(projects.id, input.projectId))
  if (!project) return { items: [], rotation: { members: [], onTriage: null, until: null } }
  const items = (await loadItems(db, [project], input.now))
    .map((found) => found.item)
    .toSorted(
      (a, b) =>
        KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
        b.build.number - a.build.number ||
        a.key.localeCompare(b.key),
    )

  const rotation = await getTriageRotation(db, project.id)
  const onTriage = rotation.startsOn
    ? rotationFor(input.now, rotation.members, rotation.startsOn)
    : null
  return {
    items,
    rotation: {
      members: rotation.members,
      onTriage,
      until: onTriage ? rotationHandover(input.now) : null,
    },
  }
}

/**
 * How many awake items of the given projects' queues are assigned to the person. Assignments are the
 * only stored part of an item, so only the projects where this person has one are read.
 */
export async function countAssignedTriage(
  db: Database,
  input: { userId: string; projectIds: readonly string[]; now: Date },
): Promise<number> {
  if (input.projectIds.length === 0) return 0
  const rows = await db
    .selectDistinct({ projectId: triageItems.projectId })
    .from(triageItems)
    .where(
      and(
        eq(triageItems.assigneeId, input.userId),
        isNull(triageItems.dismissedAt),
        inArray(triageItems.projectId, [...input.projectIds]),
      ),
    )
  const queues = await Promise.all(
    rows.map((r) => listTriage(db, { projectId: r.projectId, now: input.now })),
  )
  return queues.reduce(
    (sum, q) => sum + q.items.filter((i) => !i.snoozed && i.assignee?.id === input.userId).length,
    0,
  )
}

/**
 * How many items wait in each project's queue of a workspace (not snoozed, not dismissed), in one
 * indexed query: the sidebar needs every project's number on every fetch and must not recompute
 * any queue. The counts equal `listTriage(...).items.filter(i => !i.snoozed).length` for each
 * project; projects with nothing waiting are in the map with 0. The problems themselves are the
 * rows of `triage_problems`, kept by `refreshTriageProblems` whenever a write could change them
 * (the three rules are the ones `listTriage` shows); what people did about them is applied the
 * same way (dismissed out, snoozed out while their snooze lasts).
 */
export async function countOpenTriage(
  db: Database,
  input: { workspaceId: string; now: Date },
): Promise<Map<string, number>> {
  const rows = await db
    .select({
      projectId: projects.id,
      open: sql<number>`(count(${triageProblems.key}) filter (where ${openSql(input.now)}))::int`,
    })
    .from(projects)
    .leftJoin(triageProblems, eq(triageProblems.projectId, projects.id))
    .leftJoin(triageItems, itemOfProblem)
    .where(eq(projects.workspaceId, input.workspaceId))
    .groupBy(projects.id)
  return new Map(rows.map((r) => [r.projectId, r.open]))
}

/** What people did about a problem, if anything. */
const itemOfProblem = and(
  eq(triageItems.projectId, triageProblems.projectId),
  eq(triageItems.kind, triageProblems.kind),
  eq(triageItems.key, triageProblems.key),
)

/** SQL: a problem (with its `triage_items` row, if any) waits in the queue: neither dismissed nor snoozed. */
const openSql = (now: Date) =>
  sql`${triageItems.dismissedAt} is null and not coalesce(${snoozedSql(now)}, false)`

export namespace listWorkspaceTriage {
  /** The last item of a page; the next one starts after it. */
  export type Cursor = ItemRef

  export interface Input {
    userId: string
    workspaceSlug: string
    method?: SessionMethod | undefined
    now: Date
    limit: number
    /** Only this kind of item. */
    kind?: TriageKind | undefined
    /** Only this project's items. */
    projectSlug?: string | undefined
    /** The snoozed items instead of the waiting ones. */
    snoozed?: boolean | undefined
    after?: listWorkspaceTriage.Cursor | undefined
  }

  export interface Counts {
    /** Waiting items: neither snoozed nor dismissed. */
    open: Record<TriageKind | 'total', number>
    snoozed: number
    /** The projects with waiting items, by name. */
    projects: { slug: string; name: string; open: number }[]
  }

  export interface Result {
    items: listTriage.Item[]
    /** Where the next page starts; null on the last one. */
    next: listWorkspaceTriage.Cursor | null
    counts: listWorkspaceTriage.Counts
  }
}

/** The order of the workspace list: kind, project, then failed builds newest first and names A to Z. */
const KIND_RANK = sql`case ${triageProblems.kind} when 'flaky' then 0 when 'no_baseline' then 1 else 2 end`
const FAILED_RANK = sql`case when ${triageProblems.kind} = 'failed' then -substring(${triageProblems.key} from 7)::bigint else 0 end`
const WORKSPACE_ORDER = [
  KIND_RANK,
  sql`${projects.name}`,
  sql`${projects.id}`,
  FAILED_RANK,
  sql`${triageProblems.key}`,
]

/**
 * A page of the triage queues of every project of a workspace the person may see, and how many
 * items there are. Which items exist comes from `triage_problems` (as the sidebar's counts do, so
 * they agree), what the page shows of them from the same place as a project's own queue. Projects
 * the person may not see are in neither. Undefined when the workspace (or the named project) is
 * not visible to them; a cursor in such a project is a `NotFoundError`.
 */
export async function listWorkspaceTriage(
  db: Database,
  input: listWorkspaceTriage.Input,
): Promise<listWorkspaceTriage.Result | undefined> {
  const ws = await visibleWorkspace(db, input)
  if (!ws) return undefined
  const project = input.projectSlug
    ? await visibleProject(db, {
        userId: input.userId,
        workspaceId: ws.id,
        slug: input.projectSlug,
      })
    : undefined
  if (input.projectSlug && !project) return undefined
  const visible = and(
    eq(projects.workspaceId, ws.id),
    projectVisibleTo(input.userId, projects),
    isNull(triageItems.dismissedAt),
  )
  const snoozed = sql<boolean>`coalesce(${snoozedSql(input.now)}, false)`

  const tallies = await db
    .select({
      project: { id: projects.id, slug: projects.slug, name: projects.name },
      kind: triageProblems.kind,
      open: sql<number>`(count(*) filter (where not ${snoozed}))::int`,
      snoozed: sql<number>`(count(*) filter (where ${snoozed}))::int`,
    })
    .from(triageProblems)
    .innerJoin(projects, eq(projects.id, triageProblems.projectId))
    .leftJoin(triageItems, itemOfProblem)
    .where(visible)
    .groupBy(projects.id, triageProblems.kind)
    .orderBy(projects.name, projects.id)

  let after: SQL | undefined
  if (input.after) {
    const { projectId, kind, key } = input.after
    const [at] = await db
      .select({ name: projects.name })
      .from(projects)
      .where(
        and(
          eq(projects.id, projectId),
          eq(projects.workspaceId, ws.id),
          projectVisibleTo(input.userId, projects),
        ),
      )
    const failedNumber = kind === 'failed' ? Number(/^build:(\d{1,10})$/.exec(key)?.[1]) : 0
    assertFound(at && !Number.isNaN(failedNumber), 'Page not found')
    after = sql`(${sql.join(WORKSPACE_ORDER, sql`, `)}) > (${KIND_ORDER[kind]}::int, ${at?.name}::text, ${projectId}::uuid, ${-failedNumber}::bigint, ${key}::text)`
  }
  const refs = await db
    .select({
      projectId: triageProblems.projectId,
      kind: triageProblems.kind,
      key: triageProblems.key,
    })
    .from(triageProblems)
    .innerJoin(projects, eq(projects.id, triageProblems.projectId))
    .leftJoin(triageItems, itemOfProblem)
    .where(
      and(
        visible,
        input.snoozed ? snoozed : sql`not ${snoozed}`,
        project ? eq(projects.id, project.id) : undefined,
        input.kind ? eq(triageProblems.kind, input.kind) : undefined,
        after,
      ),
    )
    .orderBy(...WORKSPACE_ORDER)
    .limit(input.limit + 1)
  const page = refs.slice(0, input.limit)

  return {
    items: await hydratePage(db, page, input.now),
    next: refs.length > input.limit ? (page.at(-1) ?? null) : null,
    counts: countsOf(tallies, project?.id),
  }
}

/** The items a page names, in its order. One that was solved since is left out. */
async function hydratePage(
  db: Database,
  page: readonly ItemRef[],
  now: Date,
): Promise<listTriage.Item[]> {
  if (page.length === 0) return []
  const projectList = await db
    .select()
    .from(projects)
    .where(inArray(projects.id, [...new Set(page.map((r) => r.projectId))]))
  const loaded = new Map(
    (await loadItems(db, projectList, now, page)).map(({ projectId, item }) => [
      keyOf(projectId, item.kind, item.key),
      item,
    ]),
  )
  return page.flatMap((r) => loaded.get(keyOf(r.projectId, r.kind, r.key)) ?? [])
}

function countsOf(
  tallies: readonly {
    project: { id: string; slug: string; name: string }
    kind: TriageKind
    open: number
    snoozed: number
  }[],
  projectId: string | undefined,
): listWorkspaceTriage.Counts {
  const open = { total: 0, flaky: 0, no_baseline: 0, failed: 0 }
  let snoozed = 0
  const byProject = new Map<string, listWorkspaceTriage.Counts['projects'][number]>()
  for (const t of tallies) {
    if (projectId === undefined || t.project.id === projectId) {
      open[t.kind] += t.open
      open.total += t.open
      snoozed += t.snoozed
    }
    if (t.open === 0) continue
    const { id, slug, name } = t.project
    const entry = byProject.get(id) ?? { slug, name, open: 0 }
    entry.open += t.open
    byProject.set(id, entry)
  }
  return { open, snoozed, projects: [...byProject.values()] }
}
