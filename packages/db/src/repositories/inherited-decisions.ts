import { deriveReviewStatus, isMergeQueueBranch } from '@circi/core'
import { aliasedTable, and, desc, eq, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm'

import {
  builds,
  projects,
  type ReviewState,
  reviews,
  screenshotDiffs,
  screenshots,
  snapshotReviews,
} from '#schema/index.ts'
import type { Database } from '#src/client.ts'
import type { Build } from '#src/types.ts'

/**
 * Taking over a person's decision from an earlier build, and giving it back when it is withdrawn.
 *
 * The one rule, for every way a build can repeat another (a CI re-run, a push that changes nothing
 * to see, a merge queue's commit, `/circi rerun`): a decision carries over only for a screenshot
 * whose new image, base image and comparison result are all what the person saw, and never past a
 * later rejection or a decision that was taken back. In doubt, the build waits for a person.
 */

/** How many earlier builds are looked at; one further back is no longer what anyone remembers. */
const MAX_CANDIDATES = 100

/** Ids per query: each is a bound value, and Postgres allows 65535. */
const ID_CHUNK = 5000

const NOT_BY_A_PERSON = ['auto', 'rerun'] as const

export namespace inheritDecision {
  export interface Result {
    status: ReviewState
    reasons: string[]
    /** For a build with no changes, decided as a whole: the review a person made. */
    review: string | null
    /** Each with the decision a person made. */
    decisions: {
      snapshotName: string
      decision: ReviewState
      reason: string | null
      inheritedFrom: string
    }[]
  }
}

/**
 * Waits for its turn to finish, decide on, or reset builds of these projects and build names, until
 * the transaction ends. Those read and change one another's decisions, so they go one at a time: a
 * decision can't be taken back unnoticed while a build takes it over, and two builds that finish
 * together don't wait for each other's rows.
 *
 * Call it once, first thing in the transaction, with every build the transaction will touch: before
 * any lock on a build or on the triage queue. The names are locked in one fixed order, so two
 * transactions never each hold what the other waits for.
 */
export async function lockDecisions(tx: Database, buildIds: string[]): Promise<void> {
  const rows = await tx
    .selectDistinct({ projectId: builds.projectId, name: builds.name })
    .from(builds)
    .where(inArray(builds.id, buildIds))
  for (const key of rows.map((b) => `decisions:${b.projectId}:${b.name}`).toSorted()) {
    // oxlint-disable-next-line no-await-in-loop -- in order is the point
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`)
  }
}

/**
 * The decision a freshly compared build takes over, if any. Call it in the transaction that
 * finishes the build, under `lockDecisions` and after its diffs were written.
 *
 * It looks through the earlier builds with exactly the same screenshots, of the same project and
 * build name and of the same commit or pull request. Newest first, and the search ends at a
 * rejection and at a decision that was taken back (or reset by a re-run). Once the pull request
 * moved on to other screenshots, only builds of this very commit are left.
 *
 * With `again`, for a build that had taken one over and lost it: builds after it count only when
 * they show the same screenshots, because a later push with others didn't end the decision either.
 * What a person decided on the build itself was undone by then, so it doesn't count.
 */
export async function inheritDecision(
  tx: Database,
  build: Build,
  options: { again?: boolean } = {},
): Promise<inheritDecision.Result | undefined> {
  const candidates = await tx
    .select()
    .from(builds)
    .where(
      and(
        eq(builds.projectId, build.projectId),
        eq(builds.name, build.name),
        ne(builds.id, build.id),
        build.prNumber === null
          ? eq(builds.commitSha, build.commitSha)
          : or(eq(builds.commitSha, build.commitSha), eq(builds.prNumber, build.prNumber)),
      ),
    )
    .orderBy(desc(builds.number))
    .limit(MAX_CANDIDATES)
  if (candidates.length === 0) return undefined
  const ids = [build.id, ...candidates.map((c) => c.id)]
  const touched = await decidedByAPerson(tx, ids)
  // Someone decided on this build itself before it was re-run: they are asked again.
  if (!options.again && touched.has(build.id)) return undefined
  const shots = await contentHashes(tx, ids)
  const mine = await comparisons(tx, build.id)

  let onlyThisCommit = false
  for (const c of candidates) {
    const sameCommit = c.commitSha === build.commitSha
    const identical = shots.get(c.id) === shots.get(build.id)
    if (options.again && c.number > build.number && !identical) continue
    // Another pull request's changes can be in a queue's build: it says nothing about this one.
    const movesOn = !sameCommit && !identical && !isMergeQueueBranch(c.branch)
    if (c.status !== 'complete' || c.reviewStatus === 'pending') {
      if (touched.has(c.id)) return undefined
      if (c.status === 'complete' && movesOn) onlyThisCommit = true
      continue
    }
    if (identical && (sameCommit || !onlyThisCommit)) {
      // oxlint-disable-next-line no-await-in-loop -- nearly always the first one
      const taken = await takeOver(tx, mine, c)
      if (taken) return taken
    }
    if (c.reviewStatus === 'rejected') return undefined
    if (movesOn) onlyThisCommit = true
  }
  return undefined
}

/** What a build compared as `mine` can take over from a decided one, if it is enough to decide it. */
async function takeOver(
  tx: Database,
  mine: Map<string, Comparison>,
  source: Build,
): Promise<inheritDecision.Result | undefined> {
  const theirs = await comparisons(tx, source.id)
  const asSeen = (name: string) => mine.get(name)?.key === theirs.get(name)?.key
  const comparable = [...mine.values()].every((c) => c.comparable)
  const changed = [...mine].filter(([, c]) => c.needsDecision).map(([name]) => name)

  if (changed.length === 0) {
    // Nothing changed, in a project where a person approves such builds too: decided as a whole.
    if (source.conclusion !== 'no_changes' || !comparable || ![...mine.keys()].every(asSeen))
      return undefined
    const last = await decidingReview(tx, source)
    if (!last || last.source === 'auto') return undefined
    const review = last.source === 'rerun' ? last.inheritedFrom : last.id
    if (!review || !(await reviewStands(tx, review, last.state))) return undefined
    return {
      status: last.state,
      reasons: last.reason ? [last.reason] : [],
      review,
      decisions: [],
    }
  }

  const live = await tx
    .select()
    .from(snapshotReviews)
    .where(and(eq(snapshotReviews.buildId, source.id), isNull(snapshotReviews.supersededAt)))
  const standing = await standingDecisions(
    tx,
    live.flatMap((d) => (d.source === 'rerun' && d.inheritedFrom ? [d.inheritedFrom] : [])),
  )
  const carried = live.flatMap((d) => {
    if (d.source === 'auto' || !mine.get(d.snapshotName)?.needsDecision) return []
    if (!asSeen(d.snapshotName)) return []
    const root = d.source === 'rerun' ? d.inheritedFrom : d.id
    if (!root || (d.source === 'rerun' && !standing.has(root))) return []
    return [
      {
        snapshotName: d.snapshotName,
        decision: d.decision,
        reason: d.decision === 'rejected' ? d.reason : null,
        inheritedFrom: root,
      },
    ]
  })
  const status = deriveReviewStatus({
    changed,
    decisions: new Map(carried.map((d) => [d.snapshotName, d.decision])),
  })
  if (status === 'pending' || (status === 'approved' && !comparable)) return undefined
  return {
    status,
    reasons: [...new Set(carried.flatMap((d) => (d.reason ? [d.reason] : [])))],
    review: null,
    decisions: carried,
  }
}

/** Which of these snapshot decisions are still current. */
export async function standingDecisions(tx: Database, ids: string[]): Promise<Set<string>> {
  const standing = new Set<string>()
  const distinct = [...new Set(ids)]
  for (let i = 0; i < distinct.length; i += ID_CHUNK) {
    // oxlint-disable-next-line no-await-in-loop -- under Postgres's limit of bound values
    const rows = await tx
      .select({ id: snapshotReviews.id })
      .from(snapshotReviews)
      .where(
        and(
          inArray(snapshotReviews.id, distinct.slice(i, i + ID_CHUNK)),
          isNull(snapshotReviews.supersededAt),
        ),
      )
    for (const row of rows) standing.add(row.id)
  }
  return standing
}

/** Whether a build with no changes still has its status from this review, and not a later one. */
export async function reviewStands(
  tx: Database,
  reviewId: string,
  state: ReviewState,
): Promise<boolean> {
  const [review] = await tx
    .select({ id: builds.id, reviewStatus: builds.reviewStatus })
    .from(reviews)
    .innerJoin(builds, eq(builds.id, reviews.buildId))
    .where(eq(reviews.id, reviewId))
  if (review?.reviewStatus !== state) return false
  return (await decidingReview(tx, review))?.id === reviewId
}

/**
 * The review that gave a build with no changes its status: the newest that says the same. One that
 * says otherwise after it was undone.
 */
export async function decidingReview(tx: Database, build: Pick<Build, 'id' | 'reviewStatus'>) {
  if (build.reviewStatus === 'pending') return undefined
  const [review] = await tx
    .select()
    .from(reviews)
    .where(and(eq(reviews.buildId, build.id), eq(reviews.state, build.reviewStatus)))
    .orderBy(desc(reviews.createdAt))
    .limit(1)
  return review
}

/** Which of these builds a person ever decided on, also when that was taken back since. */
export async function decidedByAPerson(tx: Database, ids: string[]): Promise<Set<string>> {
  const whole = await tx
    .selectDistinct({ id: reviews.buildId })
    .from(reviews)
    .where(and(inArray(reviews.buildId, ids), notInArray(reviews.source, [...NOT_BY_A_PERSON])))
  const single = await tx
    .selectDistinct({ id: snapshotReviews.buildId })
    .from(snapshotReviews)
    .where(
      and(
        inArray(snapshotReviews.buildId, ids),
        notInArray(snapshotReviews.source, [...NOT_BY_A_PERSON]),
      ),
    )
  return new Set([...whole, ...single].map((r) => r.id))
}

/** One hash per build over its screenshots' names and bytes. A build without any has none. */
async function contentHashes(tx: Database, ids: string[]): Promise<Map<string, string>> {
  const rows = await tx
    .select({
      id: screenshots.buildId,
      hash: sql<string>`md5(json_agg(json_build_array(${screenshots.name}, ${screenshots.fileSha256}) order by ${screenshots.name})::text)`,
    })
    .from(screenshots)
    .where(inArray(screenshots.buildId, ids))
    .groupBy(screenshots.buildId)
  return new Map(rows.map((r) => [r.id, r.hash]))
}

interface Comparison {
  /**
   * Both images and everything the comparison said, as one value. The numbers are in it because
   * they tell when ignore regions changed: what a removed region hid now counts as changed pixels.
   */
  key: string
  needsDecision: boolean
  /** The server really compared it: false for an unreadable image or a baseline that is lost. */
  comparable: boolean
}

async function comparisons(tx: Database, buildId: string): Promise<Map<string, Comparison>> {
  const base = aliasedTable(screenshots, 'base')
  const head = aliasedTable(screenshots, 'head')
  const rows = await tx
    .select({ diff: screenshotDiffs, base: base.fileSha256, head: head.fileSha256 })
    .from(screenshotDiffs)
    .leftJoin(base, eq(base.id, screenshotDiffs.baseScreenshotId))
    .leftJoin(head, eq(head.id, screenshotDiffs.headScreenshotId))
    .where(eq(screenshotDiffs.buildId, buildId))
  return new Map(
    rows.map(({ diff: d, base: b, head: h }) => [
      d.name,
      {
        key: JSON.stringify([
          d.status,
          b,
          h,
          d.score,
          d.changedPixels,
          d.ignoredChangedPixels,
          d.ignoredRegions,
        ]),
        needsDecision: d.status !== 'unchanged' && d.status !== 'failed',
        comparable:
          d.status !== null &&
          d.status !== 'failed' &&
          (d.status !== 'changed' || d.changedPixels !== null),
      },
    ]),
  )
}

export namespace withdrawInherited {
  export interface Lost {
    buildId: string
    status: ReviewState
    /** When it was compared (ISO): another time since means it was run again. */
    completedAt: string | null
  }
  export interface Result {
    /** The builds that wait for a person again. */
    withdrawn: Build[]
    /** The status each of those had, to give it back if this is undone. */
    lost: Lost[]
    /** Builds of the default branch that keep the decision: the change is already merged. */
    kept: Build[]
  }
}

/**
 * Decisions a person made (`decisions` on snapshots, `whole` on builds with no changes) were changed
 * or taken back: the builds that rely on them wait for a person again. What someone decided on
 * those builds themselves stays, and so do builds of the default branch, with the baseline they
 * are. Telling the git host is the caller's.
 */
export async function withdrawInherited(
  tx: Database,
  source: Pick<Build, 'projectId'>,
  refs: { decisions: string[]; whole: string[] },
): Promise<withdrawInherited.Result> {
  const heirIds = new Set<string>()
  for (let i = 0; i < refs.decisions.length; i += ID_CHUNK) {
    // oxlint-disable-next-line no-await-in-loop -- under Postgres's limit of bound values
    const rows = await tx
      .selectDistinct({ id: snapshotReviews.buildId })
      .from(snapshotReviews)
      .where(
        and(
          inArray(snapshotReviews.inheritedFrom, refs.decisions.slice(i, i + ID_CHUNK)),
          isNull(snapshotReviews.supersededAt),
        ),
      )
    for (const row of rows) heirIds.add(row.id)
  }
  if (refs.whole.length > 0) {
    const rows = await tx
      .selectDistinct({ id: reviews.buildId })
      .from(reviews)
      .where(inArray(reviews.inheritedFrom, refs.whole))
    for (const row of rows) heirIds.add(row.id)
  }
  const result: withdrawInherited.Result = { withdrawn: [], lost: [], kept: [] }
  if (heirIds.size === 0) return result
  const [project] = await tx
    .select({ defaultBranch: projects.defaultBranch })
    .from(projects)
    .where(eq(projects.id, source.projectId))
  const heirs = await tx
    .select()
    .from(builds)
    .where(inArray(builds.id, [...heirIds]))
    .orderBy(builds.number)
    .for('update')
  for (const heir of heirs) {
    if (heir.branch !== null && heir.branch === project?.defaultBranch) {
      if (heir.reviewStatus !== 'pending') result.kept.push(heir)
      continue
    }
    // oxlint-disable-next-line no-await-in-loop -- one transaction, one connection; rarely more than a few
    const after = await withdrawFrom(tx, heir, refs)
    if (after.reviewStatus === heir.reviewStatus) continue
    result.withdrawn.push(after)
    if (heir.reviewStatus !== 'pending') {
      result.lost.push({
        buildId: heir.id,
        status: heir.reviewStatus,
        completedAt: heir.completedAt?.toISOString() ?? null,
      })
    }
  }
  return result
}

async function withdrawFrom(
  tx: Database,
  heir: Build,
  refs: { decisions: string[]; whole: string[] },
): Promise<Build> {
  for (let i = 0; i < refs.decisions.length; i += ID_CHUNK) {
    // oxlint-disable-next-line no-await-in-loop -- under Postgres's limit of bound values
    await tx
      .update(snapshotReviews)
      .set({ supersededAt: new Date() })
      .where(
        and(
          eq(snapshotReviews.buildId, heir.id),
          inArray(snapshotReviews.inheritedFrom, refs.decisions.slice(i, i + ID_CHUNK)),
          isNull(snapshotReviews.supersededAt),
        ),
      )
  }
  if (heir.status !== 'complete') return heir
  let reviewStatus = heir.reviewStatus
  if (heir.conclusion === 'no_changes') {
    const last = await decidingReview(tx, heir)
    if (last?.inheritedFrom && refs.whole.includes(last.inheritedFrom)) reviewStatus = 'pending'
  } else {
    const left = await tx
      .select({ name: snapshotReviews.snapshotName, decision: snapshotReviews.decision })
      .from(snapshotReviews)
      .where(and(eq(snapshotReviews.buildId, heir.id), isNull(snapshotReviews.supersededAt)))
    const all = await comparisons(tx, heir.id)
    reviewStatus = deriveReviewStatus({
      changed: [...all].filter(([, c]) => c.needsDecision).map(([name]) => name),
      decisions: new Map(left.map((d) => [d.name, d.decision])),
    })
  }
  const [after] = await tx
    .update(builds)
    .set({ reviewStatus })
    .where(eq(builds.id, heir.id))
    .returning()
  return after ?? heir
}
