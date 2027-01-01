import { and, eq, inArray, type SQL, sql } from 'drizzle-orm'

import { builds, projects, user } from '#schema/index.ts'
import { projectVisibleTo } from '#shared/project-visibility.ts'
import type { SessionMethod } from '#shared/session-method.ts'
import type { Database } from '#src/client.ts'

import {
  buildAuthorKeySql,
  buildFilterConditions,
  buildStateSql,
  type listBuildsForProject,
} from './builds.ts'
import { visibleProject, visibleWorkspace } from './workspace-builds.ts'

/** How many builds the lists and drawers stand for: totals behind pages that show only some. */

/** What a builds list can be grouped by with a total per group. */
export const BUILD_GROUPS = ['status', 'author', 'branch', 'project'] as const
export type BuildGroup = (typeof BUILD_GROUPS)[number]

/** Most groups counted; the total covers the builds of the others too. */
export const BUILD_GROUP_LIMIT = 100
/** Where counting a saved view's builds stops: past it the exact number tells nobody anything. */
export const VIEW_COUNT_LIMIT = 100

const GROUPS: Record<BuildGroup, { key: SQL<string | null>; label: SQL<string | null> }> = {
  status: { key: buildStateSql, label: sql`null` },
  author: {
    key: buildAuthorKeySql,
    label: sql`coalesce(max(${user.name}), max(${builds.authorLogin}))`,
  },
  branch: { key: sql`${builds.branch}`, label: sql`null` },
  project: { key: sql`${projects.slug}`, label: sql`max(${projects.name})` },
}

export namespace countBuilds {
  export interface Group {
    /**
     * The value of the filter that lists exactly these builds: `state` (see `BUILD_STATES`),
     * `author` (`login:` and a login in lower case, or `member:` and a user ID), `branch`
     * or the project's slug. Null for builds with no author or branch: the filter `without`.
     */
    key: string | null
    /** The author's or project's name; null when the key says it. */
    label: string | null
    count: number
  }

  export interface Result {
    total: number
    /** Largest first. */
    groups: countBuilds.Group[]
  }
}

/**
 * How many builds a list with these filters holds, and how many in each of its groups, in one
 * query. Undefined when the workspace (or the named project) is not visible to the person.
 */
export async function countBuilds(
  db: Database,
  input: {
    userId: string
    workspaceSlug: string
    method?: SessionMethod | undefined
    projectSlug?: string | undefined
    group: BuildGroup
    filters?: listBuildsForProject.Filters
  },
): Promise<countBuilds.Result | undefined> {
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
  const { key, label } = GROUPS[input.group]
  const rows = await db
    .select({
      key: key.as('key'),
      label: label.as('label'),
      count: sql<number>`count(*)::int`.as('n'),
      total: sql<number>`(sum(count(*)) over ())::int`.as('total'),
    })
    .from(builds)
    .innerJoin(projects, eq(projects.id, builds.projectId))
    .leftJoin(user, eq(user.id, builds.authorUserId))
    .where(
      and(
        eq(projects.workspaceId, ws.id),
        projectVisibleTo(input.userId, projects),
        project ? eq(builds.projectId, project.id) : undefined,
        ...buildFilterConditions(input.filters ?? {}),
      ),
    )
    .groupBy(sql`1`)
    .orderBy(sql`3 desc`, sql`1`)
    .limit(BUILD_GROUP_LIMIT)
  return {
    total: rows[0]?.total ?? 0,
    groups: rows.map((r) => ({ key: r.key, label: r.label, count: r.count })),
  }
}

/** How many saved views one statement counts. */
const VIEWS_PER_STATEMENT = 50

/** How many builds wait for a decision in each of these projects; none is not in the map. */
export async function countBuildsToReview(
  db: Database,
  projectIds: readonly string[],
): Promise<Map<string, number>> {
  if (projectIds.length === 0) return new Map()
  const rows = await db
    .select({ projectId: builds.projectId, n: sql<number>`count(*)::int` })
    .from(builds)
    .where(
      and(
        inArray(builds.projectId, [...projectIds]),
        ...buildFilterConditions({ reviewStatus: 'pending' }),
      ),
    )
    .groupBy(builds.projectId)
  return new Map(rows.map((r) => [r.projectId, r.n]))
}

export namespace countBuildsInViews {
  export interface View {
    id: string
    /** Null for a view across the workspace. */
    projectSlug: string | null
    filters: listBuildsForProject.Filters
  }

  export interface Count {
    id: string
    /** At most `VIEW_COUNT_LIMIT`. */
    count: number
    /** There are more than `count`. */
    more: boolean
  }
}

/**
 * How many builds each saved view lists for this person, `VIEWS_PER_STATEMENT` at a time. Each count stops just
 * past `VIEW_COUNT_LIMIT`, so a view of everything costs no more than a narrow one. The caller has
 * checked that the person belongs to the workspace.
 */
export async function countBuildsInViews(
  db: Database,
  input: { userId: string; workspaceId: string; views: readonly countBuildsInViews.View[] },
): Promise<countBuildsInViews.Count[]> {
  const found = new Map<string, number>()
  for (let i = 0; i < input.views.length; i += VIEWS_PER_STATEMENT) {
    const views = input.views.slice(i, i + VIEWS_PER_STATEMENT)
    // oxlint-disable-next-line no-await-in-loop -- one person's request takes one connection
    for (const { id, n } of await countViews(db, { ...input, views })) found.set(id, n)
  }
  return input.views.map(({ id }) => {
    const n = found.get(id) ?? 0
    return { id, count: Math.min(n, VIEW_COUNT_LIMIT), more: n > VIEW_COUNT_LIMIT }
  })
}

/** The counts of a few views, in one statement; each stops at `VIEW_COUNT_LIMIT` + 1. */
async function countViews(
  db: Database,
  input: { userId: string; workspaceId: string; views: readonly countBuildsInViews.View[] },
): Promise<{ id: string; n: number }[]> {
  const [first, ...rest] = input.views.map(({ id, projectSlug, filters }) => {
    const matching = db
      .select({ one: sql`1`.as('one') })
      .from(builds)
      .innerJoin(projects, eq(projects.id, builds.projectId))
      .where(
        and(
          eq(projects.workspaceId, input.workspaceId),
          projectVisibleTo(input.userId, projects),
          projectSlug === null ? undefined : eq(projects.slug, projectSlug),
          ...buildFilterConditions(filters),
        ),
      )
      .limit(VIEW_COUNT_LIMIT + 1)
      .as('matching')
    return db
      .select({ id: sql<string>`${id}::text`.as('id'), n: sql<number>`count(*)::int`.as('n') })
      .from(matching)
      .$dynamic()
  })
  if (!first) return []
  return rest.reduce((all, one) => all.unionAll(one), first)
}
