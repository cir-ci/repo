import { canRerun, ISSUE_LINK_KIND, isSnoozed } from '@circi/core'
import type { BuildOrder, BuildStateName } from '@circi/core'
import {
  aliasedTable,
  and,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  or,
  sql,
} from 'drizzle-orm'

import {
  type AncestryStatus,
  type BaselineSource,
  type BuildConclusion,
  type BuildStatus,
  builds,
  type DiffStatus,
  user,
  type ReviewStatus,
  files,
  reviewRequests,
  screenshotDiffs,
  screenshots,
  projects,
} from '#schema/index.ts'
import type { getBuildCounts } from '#shared/build-counts.ts'
import { buildTitleSql } from '#shared/build-title.ts'
import { containsPattern, prefixPattern } from '#shared/like.ts'
import type { Database } from '#src/client.ts'

import { type BuildPreview, buildPreviews } from './build-previews.ts'
import { buildAfterCursor, buildOrderBy, projectTie } from './builds-order.ts'
import { figmaFramesForSnapshots } from './figma.ts'
import { type GitKinds, getProjectLink } from './git-links.ts'
import { listBuildLinks } from './integration-links.ts'
import {
  listBuildReviews,
  listSnapshotReviews,
  type ReviewEntry,
  type SnapshotReviewEntry,
} from './review-decisions.ts'

/** Build read models for the dashboard: shaped for the UI, read-only, free to join widely. */

export namespace listBuildsForProject {
  export interface Item {
    id: string
    number: number
    name: string
    /** Its pull request's title, else its commit's first line; null when neither is known. */
    title: string | null
    commitSha: string
    branch: string | null
    prNumber: number | null
    status: BuildStatus
    conclusion: BuildConclusion | null
    reviewStatus: ReviewStatus
    createdAt: Date
    counts: getBuildCounts.Counts
    /** Its first changed, added or removed screenshots, by name (`PREVIEW_LIMIT`). */
    preview: BuildPreview[]
    author: listBuildsForProject.Author | null
  }

  /** Who made a build: the login the CI or git host gave, and the member it matched, if any. */
  export interface Author {
    login: string
    /** The member's name, when the author is matched to one. */
    name: string | null
    /** The member's profile picture, when matched and they have one. */
    avatarUrl: string | null
  }

  /** Narrows a project's builds list; every field given must match. */
  export interface Filters {
    /** The build's own status (uploading, complete, error…). */
    status?: BuildStatus
    /** The review state. */
    reviewStatus?: ReviewStatus
    /** Exactly this branch. */
    branch?: string
    /** A branch whose name contains this text, in any case. */
    branchContains?: string
    /** Free text: a build number, PR number, commit prefix, build name, title, branch or author name. */
    text?: string
    /** What the dashboard calls the build, one word for its status, conclusion and review. */
    state?: BuildStateName
    /** Only builds nobody is known to have made, or that name no branch. */
    without?: 'author' | 'branch'
    /** A login (any case), a member's user id, or the key of an author group (`countBuilds`). */
    author?: string
    /** A member's user id: builds with an open review request for them. */
    reviewer?: string
    /** The build's name (a project can upload several per commit). */
    name?: string
    /** Created at or after. */
    from?: Date
    /** Created before. */
    to?: Date
  }
}

function toAuthor(
  build: { authorLogin: string | null },
  member: { name: string; image: string | null } | null,
): listBuildsForProject.Author | null {
  const login = build.authorLogin ?? member?.name
  return login ? { login, name: member?.name ?? null, avatarUrl: member?.image ?? null } : null
}

/** The builds a free-text `q` finds: by number, PR number, commit prefix, name, title, branch or author. */
function textCondition(text: string) {
  const like = containsPattern(text)
  const numeric = /^#?(\d{1,9})$/.exec(text.trim())
  const n = numeric ? Number(numeric[1]) : undefined
  return or(
    n === undefined ? undefined : or(eq(builds.number, n), eq(builds.prNumber, n)),
    /^[0-9a-f]{4,40}$/i.test(text.trim())
      ? ilike(builds.commitSha, prefixPattern(text.trim()))
      : undefined,
    ilike(builds.name, like),
    ilike(builds.branch, like),
    ilike(buildTitleSql, like),
    ilike(builds.authorLogin, like),
    sql`exists (select 1 from ${user} where ${user.id} = ${builds.authorUserId} and ${user.name} ilike ${like})`,
  )
}

/**
 * The review filter. "Pending" is what the dashboard calls Needs review: a finished build with
 * changes still to decide. A build that failed, is still processing or has no changes also holds
 * the default `pending` review status, but has nothing to review, so it is left out.
 */
function reviewStatusCondition(status: NonNullable<listBuildsForProject.Filters['reviewStatus']>) {
  if (status !== 'pending') return eq(builds.reviewStatus, status)
  return and(
    eq(builds.reviewStatus, 'pending'),
    eq(builds.status, 'complete'),
    sql`${builds.conclusion} is distinct from 'no_changes'`,
  )
}

/** SQL: what the dashboard calls a build (its `buildState`), from the stored columns. */
export const buildStateSql = sql<string>`(case
  when ${builds.status} in ('pending', 'uploading') then 'uploading'
  when ${builds.status} = 'processing' then 'processing'
  when ${builds.status} = 'error' then 'failed'
  when ${builds.status} = 'expired' then 'expired'
  when ${builds.reviewStatus} = 'rejected' then 'rejected'
  when ${builds.conclusion} = 'no_changes' then 'no_changes'
  when ${builds.reviewStatus} = 'approved' then 'approved'
  else 'review' end)`

/**
 * SQL: the author a build is counted under: `login:` and the login in lower case, whether or not it
 * is matched to a member, else `member:` and the member's ID. An uploader can claim any login; the
 * prefixes keep one from passing for a member's ID. The `author` filter takes these keys too.
 */
export const buildAuthorKeySql = sql<
  string | null
>`coalesce('login:' || lower(${builds.authorLogin}), 'member:' || ${builds.authorUserId})`

/** A group's key finds exactly that group; other text is a login (any case) or a member's ID. */
function authorCondition(author: string) {
  return /^(login|member):/.test(author)
    ? sql`${buildAuthorKeySql} = ${author}`
    : sql`(lower(${builds.authorLogin}) = lower(${author}) or ${builds.authorUserId} = ${author})`
}

export function buildFilterConditions(f: listBuildsForProject.Filters) {
  return [
    f.text === undefined ? undefined : textCondition(f.text),
    f.status ? eq(builds.status, f.status) : undefined,
    f.reviewStatus ? reviewStatusCondition(f.reviewStatus) : undefined,
    f.branch === undefined ? undefined : eq(builds.branch, f.branch),
    f.branchContains === undefined
      ? undefined
      : ilike(builds.branch, containsPattern(f.branchContains)),
    f.name === undefined ? undefined : eq(builds.name, f.name),
    f.author === undefined ? undefined : authorCondition(f.author),
    f.state ? sql`${buildStateSql} = ${f.state}` : undefined,
    f.without === 'author' ? sql`${buildAuthorKeySql} is null` : undefined,
    f.without === 'branch' ? isNull(builds.branch) : undefined,
    f.reviewer === undefined
      ? undefined
      : sql`exists (select 1 from ${reviewRequests} where ${reviewRequests.buildId} = ${builds.id} and ${reviewRequests.reviewerId} = ${f.reviewer} and ${reviewRequests.state} = 'open')`,
    f.from ? gte(builds.createdAt, f.from) : undefined,
    f.to ? lt(builds.createdAt, f.to) : undefined,
  ]
}

export async function listBuildsForProject(
  db: Database,
  projectId: string,
  options: {
    limit: number
    /** The build number the page starts after, in `order`. */
    beforeNumber?: number
    filters?: listBuildsForProject.Filters
    /** Default newest first. */
    order?: BuildOrder
  },
): Promise<listBuildsForProject.Item[]> {
  const order = options.order ?? 'newest'
  const after = options.beforeNumber
  const found = await db
    .select({ build: builds, member: { name: user.name, image: user.image } })
    .from(builds)
    .leftJoin(user, eq(user.id, builds.authorUserId))
    .where(
      and(
        eq(builds.projectId, projectId),
        after === undefined
          ? undefined
          : order === 'newest'
            ? lt(builds.number, after)
            : order === 'oldest'
              ? gt(builds.number, after)
              : buildAfterCursor(
                  order,
                  projectTie,
                  (c) => sql`${c.projectId} = ${projectId} and ${c.number} = ${after}`,
                ),
        ...buildFilterConditions(options.filters ?? {}),
      ),
    )
    .orderBy(...buildOrderBy(order, projectTie))
    .limit(options.limit)
  return hydrateBuildList(db, found)
}

/** The builds with their screenshot counts and authors: what both builds lists show. */
export async function hydrateBuildList(
  db: Database,
  found: {
    build: typeof builds.$inferSelect
    member: { name: string; image: string | null } | null
  }[],
): Promise<listBuildsForProject.Item[]> {
  if (found.length === 0) return []
  const rows = found.map((f) => f.build)
  const members = new Map(found.map((f) => [f.build.id, f.member]))
  const counts = await db
    .select({
      buildId: screenshotDiffs.buildId,
      status: screenshotDiffs.status,
      n: sql<number>`count(*)::int`,
    })
    .from(screenshotDiffs)
    .where(
      inArray(
        screenshotDiffs.buildId,
        rows.map((r) => r.id),
      ),
    )
    .groupBy(screenshotDiffs.buildId, screenshotDiffs.status)
  const previews = await buildPreviews(
    db,
    rows.map((r) => r.id),
  )
  const byBuild = new Map<string, getBuildCounts.Counts>()
  for (const c of counts) {
    const entry = byBuild.get(c.buildId) ?? emptyCounts()
    if (c.status && c.status in entry) entry[c.status] += c.n
    entry.total += c.n
    byBuild.set(c.buildId, entry)
  }
  return rows.map((b) => ({
    id: b.id,
    number: b.number,
    name: b.name,
    title: b.prTitle ?? b.commitTitle,
    commitSha: b.commitSha,
    branch: b.branch,
    prNumber: b.prNumber,
    status: b.status,
    conclusion: b.conclusion,
    reviewStatus: b.reviewStatus,
    createdAt: b.createdAt,
    counts: byBuild.get(b.id) ?? emptyCounts(),
    preview: previews.get(b.id) ?? [],
    author: toAuthor(b, members.get(b.id) ?? null),
  }))
}

function emptyCounts(): getBuildCounts.Counts {
  return { added: 0, removed: 0, changed: 0, unchanged: 0, failed: 0, total: 0 }
}

export namespace getBuildDetail {
  export interface ImageRef {
    sha256: string
    width: number | null
    height: number | null
  }

  export interface DiffItem {
    id: string
    name: string
    status: DiffStatus | null
    score: number | null
    changedPixels: number | null
    sizeChanged: boolean
    /** Where it changed: see `screenshotDiffs.footprint` and `changedAreas`. */
    footprint: string | null
    changedAreas: [number, number, number, number][] | null
    errorMessage: string | null
    head:
      | (getBuildDetail.ImageRef & { thumbnail: string | null; metadata: Record<string, unknown> })
      | null
    base: (getBuildDetail.ImageRef & { thumbnail: string | null }) | null
    diff: getBuildDetail.ImageRef | null
    /** The Figma frame the snapshot is linked to, if any. */
    figma: figmaFramesForSnapshots.Frame | null
    /** The current decision on the snapshot, if any. */
    review: Omit<SnapshotReviewEntry, 'name'> | null
  }

  export interface Detail {
    build: Omit<listBuildsForProject.Item, 'counts'> & {
      baseBranch: string | null
      ancestryStatus: AncestryStatus
      baselineSource: BaselineSource | null
      errorMessage: string | null
      /** Whether it can be compared again; false when its upload never finished. */
      canRerun: boolean
      completedAt: Date | null
      counts: getBuildCounts.Counts
    }
    baseline: { number: number; commitSha: string; branch: string | null } | null
    /** Approve/reject decisions, newest first. */
    reviews: ReviewEntry[]
    diffs: getBuildDetail.DiffItem[]
    /** Issues created from the build, oldest first. */
    issues: { key: string; url: string; title: string }[]
    /**
     * The project's review target and when the soonest open request runs out (null when no request
     * is open and unsnoozed, or the project has no target).
     */
    reviewTarget: { hours: number | null; dueAt: Date | null }
    /** The member the build's author is matched to; null when the author is only a git login. */
    authorUserId: string | null
    /** The people who get notified about the build: its author and whoever was asked to review. */
    watchers: { id: string; name: string; image: string | null }[]
    /** The pull request the build is for; `repo` is the connected repository, when there is one. */
    pullRequest: { number: number; repo: string | null } | null
    /** The newest build that took this one's place on its branch: see `replacementOf`. */
    replacedBy: { number: number } | null
  }
}

/**
 * The newest build that took the place of `build` on its branch. CirCI closes the review requests of
 * every older build of the branch when one is uploaded (`finalizeBuild`), unless the project keeps
 * them open; this names the build to look at instead, so it asks for more: a finished comparison
 * (not a failed or expired one), the same name (another has other screenshots), and the same pull
 * request, or none for both (a fork's branch can have the same name). Never on the default branch,
 * where an older build stays the baseline of what was made from its commit.
 */
async function replacementOf(
  db: Database,
  build: typeof builds.$inferSelect,
  project: { defaultBranch: string; closeReviewsOnNewerBuild: boolean } | undefined,
): Promise<{ number: number } | null> {
  if (!project?.closeReviewsOnNewerBuild) return null
  if (build.branch === null || build.branch === project.defaultBranch) return null
  const [newest] = await db
    .select({ number: builds.number })
    .from(builds)
    .where(
      and(
        eq(builds.projectId, build.projectId),
        eq(builds.branch, build.branch),
        eq(builds.name, build.name),
        gt(builds.number, build.number),
        eq(builds.status, 'complete'),
        build.prNumber === null ? isNull(builds.prNumber) : eq(builds.prNumber, build.prNumber),
      ),
    )
    .orderBy(desc(builds.number))
    .limit(1)
  return newest ?? null
}

export async function getBuildDetail(
  db: Database,
  projectId: string,
  number: number,
  gitKinds: GitKinds = [],
): Promise<getBuildDetail.Detail | undefined> {
  const [build] = await db
    .select()
    .from(builds)
    .where(and(eq(builds.projectId, projectId), eq(builds.number, number)))
  if (!build) return undefined
  const [list] = await listBuildsForProject(db, projectId, { limit: 1, beforeNumber: number + 1 })
  const counts = list?.id === build.id ? list.counts : emptyCounts()

  const baseline = build.baseBuildId
    ? ((
        await db
          .select({ number: builds.number, commitSha: builds.commitSha, branch: builds.branch })
          .from(builds)
          .where(eq(builds.id, build.baseBuildId))
      )[0] ?? null)
    : null

  const head = aliasedTable(screenshots, 'head')
  const base = aliasedTable(screenshots, 'base')
  const headFile = aliasedTable(files, 'head_file')
  const baseFile = aliasedTable(files, 'base_file')
  const diffFile = aliasedTable(files, 'diff_file')
  const rows = await db
    .select({
      diff: screenshotDiffs,
      head: { sha256: head.fileSha256, thumbnail: head.thumbnailSha256, metadata: head.metadata },
      headDims: { width: headFile.width, height: headFile.height },
      base: { sha256: base.fileSha256, thumbnail: base.thumbnailSha256 },
      baseDims: { width: baseFile.width, height: baseFile.height },
      diffDims: { width: diffFile.width, height: diffFile.height },
    })
    .from(screenshotDiffs)
    .leftJoin(head, eq(head.id, screenshotDiffs.headScreenshotId))
    .leftJoin(base, eq(base.id, screenshotDiffs.baseScreenshotId))
    .leftJoin(headFile, eq(headFile.sha256, head.fileSha256))
    .leftJoin(baseFile, eq(baseFile.sha256, base.fileSha256))
    .leftJoin(diffFile, eq(diffFile.sha256, screenshotDiffs.diffFileSha256))
    .where(eq(screenshotDiffs.buildId, build.id))
    .orderBy(screenshotDiffs.name)

  const decisions = await listBuildReviews(db, build.id)
  const snapshotDecisions = new Map(
    (await listSnapshotReviews(db, build.id)).map(({ name, ...r }) => [name, r]),
  )
  const frames = await figmaFramesForSnapshots(
    db,
    projectId,
    rows.map((r) => r.diff.name),
  )
  const issues = (await listBuildLinks(db, build.id, ISSUE_LINK_KIND)).map((l) => ({
    key: l.externalRef,
    url: l.url ?? '',
    title: l.title ?? l.externalRef,
  }))

  const [project] = await db
    .select({
      hours: projects.reviewTargetHours,
      defaultBranch: projects.defaultBranch,
      closeReviewsOnNewerBuild: projects.closeReviewsOnNewerBuild,
    })
    .from(projects)
    .where(eq(projects.id, projectId))
  const asked = await db
    .select({
      id: user.id,
      name: user.name,
      image: user.image,
      dueAt: reviewRequests.dueAt,
      snoozedUntil: reviewRequests.snoozedUntil,
      snoozeKind: reviewRequests.snoozeKind,
    })
    .from(reviewRequests)
    .innerJoin(user, eq(user.id, reviewRequests.reviewerId))
    .where(and(eq(reviewRequests.buildId, build.id), eq(reviewRequests.state, 'open')))
    .orderBy(reviewRequests.createdAt)
  const now = new Date()
  const dues = asked.flatMap((r) => (r.dueAt && !isSnoozed(r, now) ? [r.dueAt] : []))
  const author = build.authorUserId
    ? (
        await db
          .select({ id: user.id, name: user.name, image: user.image })
          .from(user)
          .where(eq(user.id, build.authorUserId))
      )[0]
    : undefined
  const watchers = new Map<string, { id: string; name: string; image: string | null }>()
  for (const p of [...(author ? [author] : []), ...asked]) {
    watchers.set(p.id, { id: p.id, name: p.name, image: p.image })
  }
  const link = build.prNumber ? await getProjectLink(db, projectId, gitKinds) : undefined

  return {
    reviewTarget: {
      hours: project?.hours ?? null,
      dueAt: dues.length > 0 ? new Date(Math.min(...dues.map((d) => d.getTime()))) : null,
    },
    authorUserId: author?.id ?? null,
    watchers: [...watchers.values()],
    replacedBy: await replacementOf(db, build, project),
    pullRequest: build.prNumber ? { number: build.prNumber, repo: link?.repoRef ?? null } : null,
    build: {
      id: build.id,
      number: build.number,
      name: build.name,
      title: build.prTitle ?? build.commitTitle,
      commitSha: build.commitSha,
      branch: build.branch,
      prNumber: build.prNumber,
      baseBranch: build.baseBranch,
      status: build.status,
      conclusion: build.conclusion,
      reviewStatus: build.reviewStatus,
      ancestryStatus: build.ancestryStatus,
      baselineSource: build.baselineSource,
      errorMessage: build.errorMessage,
      canRerun: canRerun(build),
      createdAt: build.createdAt,
      completedAt: build.completedAt,
      counts,
      preview: list?.id === build.id ? list.preview : [],
      author: list?.id === build.id ? list.author : null,
    },
    baseline,
    reviews: decisions,
    issues,
    diffs: rows.map((r) => ({
      id: r.diff.id,
      name: r.diff.name,
      status: r.diff.status,
      score: r.diff.score,
      changedPixels: r.diff.changedPixels,
      sizeChanged: r.diff.sizeChanged,
      footprint: r.diff.footprint,
      changedAreas: r.diff.changedAreas,
      errorMessage: r.diff.errorMessage,
      head: r.head?.sha256
        ? {
            sha256: r.head.sha256,
            thumbnail: r.head.thumbnail,
            metadata: r.head.metadata ?? {},
            width: r.headDims?.width ?? null,
            height: r.headDims?.height ?? null,
          }
        : null,
      base: r.base?.sha256
        ? {
            sha256: r.base.sha256,
            thumbnail: r.base.thumbnail,
            width: r.baseDims?.width ?? null,
            height: r.baseDims?.height ?? null,
          }
        : null,
      diff: r.diff.diffFileSha256
        ? {
            sha256: r.diff.diffFileSha256,
            width: r.diffDims?.width ?? null,
            height: r.diffDims?.height ?? null,
          }
        : null,
      figma: frames.get(r.diff.name) ?? null,
      review: snapshotDecisions.get(r.diff.name) ?? null,
    })),
  }
}
