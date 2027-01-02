import { deriveReviewStatus, assertFound, type LeftOutReason, whyLeftOut } from '@circi/core'
import { and, desc, eq, inArray, isNull, ne } from 'drizzle-orm'

import {
  builds,
  type ReviewSource,
  type ReviewState,
  type ReviewStatus,
  reviews,
  screenshotDiffs,
  snapshotReviews,
  projects,
  user,
} from '#schema/index.ts'
import type { Database } from '#src/client.ts'
import { ConflictError } from '#src/errors.ts'
import type { Build } from '#src/types.ts'

import {
  decidingReview,
  inheritDecision,
  lockDecisions,
  reviewStands,
  standingDecisions,
  withdrawInherited,
} from './inherited-decisions.ts'
import { refreshTriageProblems } from './triage-problems.ts'

/**
 * Approving and rejecting snapshots and builds (PLAN §7.4). A decision is stored per snapshot
 * (`snapshot_reviews`); the build's `review_status` is derived from them, and `reviews` keeps a
 * row each time that derived status becomes approved or rejected. The status is what makes an
 * approved build a baseline for later builds and what the merge gate reads.
 */

/** Rows per INSERT/UPDATE: each row binds under 10 parameters, and Postgres allows 65535. */
const SNAPSHOT_REVIEW_CHUNK = 5000

function* chunks<T>(items: T[], size: number): Generator<T[]> {
  for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size)
}

/**
 * Records decisions on snapshots of a build, then derives the build's `review_status` from the
 * current decision of each changed snapshot (`deriveReviewStatus` in `@circi/core`), in the same
 * transaction. Only a finished build with changes can be reviewed, and only its changed
 * snapshots can be decided. Deciding a snapshot the same way again changes nothing, so a double
 * click doesn't pile up history; changing your mind supersedes the earlier decision (kept for the
 * timeline). With `seen` (or `seenBuild`), what is no longer as the person saw it is left as it is and
 * listed in `leftOut`: nothing can change between that check and the decision, because whatever
 * compares the build again or decides on it waits for the same locks. `changed` is true when the
 * build's derived status moved. Data only: announcing a decision is `reviewSnapshots` in
 * `@circi/services`.
 */
export async function recordSnapshotReviews(
  db: Database,
  input: recordSnapshotReviews.Input,
  addedFlaky?: string[],
): Promise<recordSnapshotReviews.Result> {
  return db.transaction(async (tx) => {
    await lockDecisions(tx, [input.buildId])
    const result = await decideSnapshots(tx, input)
    // The queue's no-baseline problems depend on what is approved.
    const added = await refreshTriageProblems(tx, result.build.projectId, {
      branch: result.build.branch,
    })
    addedFlaky?.push(...added)
    // What this replaced, or what that was taken over from: a person now says otherwise. Confirming
    // a decision that was taken over takes nothing back.
    const { replacedRefs, ...rest } = result
    const whole =
      result.changed && result.build.conclusion === 'no_changes'
        ? await reviewRefs(tx, result.build.id)
        : []
    return {
      ...rest,
      ...(await withdrawFromHeirs(tx, result.build, { decisions: replacedRefs, whole })),
    }
  })
}

/** Reopens the builds that rely on these decisions, and what hangs on their status. */
async function withdrawFromHeirs(
  tx: Database,
  build: Pick<Build, 'projectId'>,
  refs: { decisions: string[]; whole: string[] },
): Promise<withdrawInherited.Result> {
  const result = await withdrawInherited(tx, build, refs)
  for (const branch of new Set(result.withdrawn.map((b) => b.branch))) {
    // eslint-disable-next-line no-await-in-loop -- one transaction; nearly always one branch
    await refreshTriageProblems(tx, build.projectId, { branch })
  }
  return result
}

/** The reviews a person made that a build with no changes had its status from, its own or not. */
async function reviewRefs(tx: Database, buildId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: reviews.id, inheritedFrom: reviews.inheritedFrom })
    .from(reviews)
    .where(eq(reviews.buildId, buildId))
  return rows.map((row) => row.inheritedFrom ?? row.id)
}

type Decided = Omit<recordSnapshotReviews.Result, keyof withdrawInherited.Result> & {
  /** The person's decisions this one contradicts: what it replaced, or what that was taken over from. */
  replacedRefs: string[]
}
type Restored = Omit<restoreSnapshotReviews.Result, keyof withdrawInherited.Result | 'restored'> & {
  /** For a build decided as a whole: the review that was undone. */
  undoneReview?: string
}

async function decideSnapshots(tx: Database, input: recordSnapshotReviews.Input): Promise<Decided> {
  const [build] = await tx.select().from(builds).where(eq(builds.id, input.buildId)).for('update')
  assertFound(build, 'Build not found')
  if (build.status !== 'complete') {
    throw new ConflictError(
      `Build #${build.number} is ${build.status}; it can be reviewed once it's complete`,
    )
  }
  if (input.seen && build.conclusion !== 'changes_detected') {
    // It was compared again, and nothing in it differs now: a decision on screenshots is not one on it.
    const names = requested(input, [], new Map())
    return nothingDecided(
      build,
      names.length === 0
        ? [{ name: null, reason: 'compared_again', decision: null }]
        : names.map((name) => ({ name, reason: 'compared_again', decision: null })),
    )
  }
  if (build.conclusion !== 'changes_detected') {
    const [project] = await tx
      .select({ autoApprove: projects.autoApproveNoChanges })
      .from(projects)
      .where(eq(projects.id, build.projectId))
    // A project that doesn't approve no-change builds on their own has them decided by a person:
    // there are no snapshots to decide, so the decision is the build's.
    if (build.conclusion === 'no_changes' && project && !project.autoApprove) {
      return decideBuildWithoutChanges(tx, build, input)
    }
    throw new ConflictError(`Build #${build.number} has no changes to review`)
  }
  if (input.seenBuild) {
    if (input.seenBuild.completedAt === (build.completedAt?.toISOString() ?? null)) {
      throw new ConflictError(
        `Build #${build.number} has changes: say what was seen of each screenshot`,
      )
    }
    return nothingDecided(build, [{ name: null, reason: 'compared_again', decision: null }])
  }
  const comparisons = await listChangedSnapshots(tx, build.id)
  const changed = comparisons.map((c) => c.name)
  const current = await currentDecisions(tx, build.id)

  let names = requested(input, changed, current)
  let leftOut: recordSnapshotReviews.LeftOut[] = []
  if (input.seen) {
    const kept = await asSeen(tx, names, input, { comparisons, current })
    names = kept.names
    leftOut = kept.leftOut
  } else if (Array.isArray(input.snapshotNames)) {
    const known = new Set(changed)
    const unknown = names.filter((n) => !known.has(n))
    if (unknown.length > 0) {
      throw new ConflictError(`Not a changed snapshot of build #${build.number}: ${unknown[0]}`)
    }
  }

  const reason = input.decision === 'rejected' ? input.reason || null : null
  const decided: string[] = []
  const insertedIds: string[] = []
  const supersededIds: string[] = []
  const now = new Date()
  // Agreeing with a decision that was taken over makes it this person's own: it then stands
  // whatever happens to the first one.
  const toDecide = names.filter((name) => {
    const live = current.get(name)
    return live?.decision !== input.decision || (live.source === 'rerun' && input.userId !== null)
  })
  const replacedRefs = toDecide.flatMap((name) => {
    const live = current.get(name)
    return live && live.decision !== input.decision ? [live.inheritedFrom ?? live.id] : []
  })
  // Set-based: one UPDATE for everything superseded, then multi-row INSERTs (chunked under
  // Postgres's bind-parameter limit), so the statement count doesn't grow with the snapshots.
  for (const chunk of chunks(toDecide, SNAPSHOT_REVIEW_CHUNK)) {
    // eslint-disable-next-line no-await-in-loop -- one transaction, one connection
    const replaced = await tx
      .update(snapshotReviews)
      .set({ supersededAt: now })
      .where(
        and(
          eq(snapshotReviews.buildId, build.id),
          inArray(snapshotReviews.snapshotName, chunk),
          isNull(snapshotReviews.supersededAt),
        ),
      )
      .returning({ id: snapshotReviews.id })
    supersededIds.push(...replaced.map((r) => r.id))
    // eslint-disable-next-line no-await-in-loop -- one transaction, one connection
    const rows = await tx
      .insert(snapshotReviews)
      .values(
        chunk.map((snapshotName) => ({
          buildId: build.id,
          snapshotName,
          decision: input.decision,
          userId: input.userId,
          source: input.source ?? ('ui' as const),
          reason,
          createdAt: now,
        })),
      )
      .returning()
    insertedIds.push(...rows.map((r) => r.id))
    for (const row of rows) current.set(row.snapshotName, row)
  }
  decided.push(...toDecide)

  const status = deriveReviewStatus({
    changed,
    decisions: new Map([...current].map(([n, c]) => [n, c.decision])),
  })
  const previousStatus = build.reviewStatus
  if (status === previousStatus) {
    return {
      build,
      changed: false,
      previousStatus,
      decided,
      reviewerName: null,
      reasons: [],
      insertedIds,
      supersededIds,
      replacedRefs,
      reviewId: null,
      leftOut,
    }
  }
  const [updated] = await tx
    .update(builds)
    .set({ reviewStatus: status })
    .where(eq(builds.id, build.id))
    .returning()
  if (!updated) throw new Error('update returned no row')
  const reasons = [
    ...new Set(
      changed
        .map((n) => current.get(n))
        .filter((c) => c?.decision === 'rejected' && c.reason)
        .map((c) => c?.reason ?? ''),
    ),
  ]
  let reviewId: string | null = null
  if (status !== 'pending') {
    const [row] = await tx
      .insert(reviews)
      .values({
        buildId: build.id,
        userId: input.userId,
        state: status,
        source: input.source ?? 'ui',
        reason: status === 'rejected' ? reasons.join('\n') || null : null,
      })
      .returning({ id: reviews.id })
    reviewId = row?.id ?? null
  }
  const [reviewer] = input.userId
    ? await tx.select({ name: user.name }).from(user).where(eq(user.id, input.userId))
    : []
  return {
    build: updated,
    changed: true,
    previousStatus,
    decided,
    reviewerName: reviewer?.name ?? null,
    reasons,
    insertedIds,
    supersededIds,
    replacedRefs,
    reviewId,
    leftOut,
  }
}

/** The names a decision is about; more than are left once `seen` is checked. */
function requested(
  { snapshotNames, seen }: recordSnapshotReviews.Input,
  changed: string[],
  current: ReadonlyMap<string, unknown>,
): string[] {
  if (Array.isArray(snapshotNames)) return [...new Set(snapshotNames)]
  if (snapshotNames === 'all') {
    return [...new Set([...changed, ...(seen ?? []).map((s) => s.name)])]
  }
  // One that was seen with a decision isn't undecided, even if that was taken back since.
  const decidedThen = new Set(seen?.flatMap((s) => (s.decision === null ? [] : [s.name])))
  const undecided = changed.filter((n) => !current.has(n) && !decidedThen.has(n))
  const seenUndecided = (seen ?? []).flatMap((s) => (s.decision === null ? [s.name] : []))
  return [...new Set([...undecided, ...seenUndecided])]
}

/** Parts `names` into what is still as the person saw it, and what isn't, with the reason. */
async function asSeen(
  tx: Database,
  names: string[],
  input: recordSnapshotReviews.Input,
  now: {
    comparisons: { id: string; name: string }[]
    current: Awaited<ReturnType<typeof currentDecisions>>
  },
): Promise<{ names: string[]; leftOut: recordSnapshotReviews.LeftOut[] }> {
  const seen = new Map(input.seen?.map((s) => [s.name, s]))
  const comparisons = new Map(now.comparisons.map((c) => [c.name, c.id]))
  const kept: string[] = []
  const out: { name: string; reason: LeftOutReason }[] = []
  for (const name of names) {
    const comparison = comparisons.get(name)
    const reason = whyLeftOut({
      seen: seen.get(name),
      now: comparison === undefined ? undefined : { comparison, decision: now.current.get(name) },
      deciding: input,
    })
    if (reason) out.push({ name, reason })
    else kept.push(name)
  }
  const nameOf = await userNames(
    tx,
    out.map(({ name }) => now.current.get(name)?.userId),
  )
  return {
    names: kept,
    leftOut: out.map(({ name, reason }) => {
      const live = now.current.get(name)
      const decision = live ? { decision: live.decision, by: nameOf(live.userId) } : null
      return { name, reason, decision }
    }),
  }
}

/** Looks the people up once; the result answers null for nobody, or an account that is gone. */
async function userNames(
  db: Database,
  userIds: (string | null | undefined)[],
): Promise<(id: string | null) => string | null> {
  const ids = [...new Set(userIds.filter((id) => typeof id === 'string'))]
  const people =
    ids.length === 0
      ? []
      : await db.select({ id: user.id, name: user.name }).from(user).where(inArray(user.id, ids))
  const names = new Map(people.map((p) => [p.id, p.name]))
  return (id) => (id === null ? null : (names.get(id) ?? null))
}

const nothingDecided = (build: Build, leftOut: recordSnapshotReviews.LeftOut[] = []): Decided => ({
  build,
  changed: false,
  previousStatus: build.reviewStatus,
  decided: [],
  reviewerName: null,
  reasons: [],
  insertedIds: [],
  supersededIds: [],
  replacedRefs: [],
  reviewId: null,
  leftOut,
})

export namespace recordSnapshotReviews {
  export interface Input {
    buildId: string
    /** Null for automatic decisions. */
    userId: string | null
    decision: ReviewState
    /** Names to decide; `all` is every changed snapshot, `undecided` those with no decision yet. */
    snapshotNames: string[] | 'all' | 'undecided'
    source?: ReviewSource
    /** Why the snapshots were rejected; stored only with a rejection. */
    reason?: string | null
    /**
     * What the person saw of each snapshot: only what is still so is decided (`whyLeftOut`). A
     * comparison is a row of `screenshot_diffs`, a decision one of `snapshot_reviews`.
     */
    seen?: { name: string; comparison: string; decision?: string | null | undefined }[] | undefined
    /** The same for a build decided as a whole; its decision is a row of `reviews`. */
    seenBuild?: { completedAt: string | null; decision?: string | null | undefined } | undefined
  }

  /** What wasn't decided because it is no longer what the person saw. */
  export interface LeftOut {
    /** Null for the build itself, one without changes. */
    name: string | null
    reason: LeftOutReason
    /** The decision in force, and the name of whoever made it. */
    decision: { decision: ReviewState; by: string | null } | null
  }

  export interface Result {
    build: Build
    /** True when the build's derived review status moved. */
    changed: boolean
    previousStatus: ReviewStatus
    /** The snapshots whose decision actually changed. */
    decided: string[]
    reviewerName: string | null
    /** The reasons of the rejected snapshots (only when `changed`). */
    reasons: string[]
    /** The decision rows this call wrote, and the ones it put into history (for `restoreSnapshotReviews`). */
    insertedIds: string[]
    supersededIds: string[]
    /** The `reviews` row written when the build's status became approved or rejected. */
    reviewId: string | null
    /** Empty without `seen`. */
    leftOut: LeftOut[]
    /** Builds that had taken over the decision and wait for a person again. */
    withdrawn: Build[]
    /** The status each of those had (for `restoreSnapshotReviews`). */
    lost: withdrawInherited.Lost[]
    /** Builds of the default branch that had, and keep it: the change is already merged. */
    kept: Build[]
  }
}

/**
 * A decision on the whole build: every changed snapshot is decided the same way (replacing
 * earlier decisions). Kept so build-level callers (git host actions, bulk review) read as before.
 */
export async function recordReview(
  db: Database,
  input: recordReview.Input,
): Promise<recordSnapshotReviews.Result> {
  const { state, ...rest } = input
  return recordSnapshotReviews(db, { ...rest, decision: state, snapshotNames: 'all' })
}
export namespace recordReview {
  export interface Input {
    buildId: string
    userId: string | null
    state: ReviewState
    source?: ReviewSource
    reason?: string | null
  }
}

/**
 * Names of a build's snapshots that differ from the baseline and so need a decision: everything
 * but unchanged and failed (a screenshot the server couldn't read has nothing to approve, and
 * must never become a baseline).
 */
export async function listChangedSnapshotNames(db: Database, buildId: string): Promise<string[]> {
  return (await listChangedSnapshots(db, buildId)).map((r) => r.name)
}

/** The same with the ID of each one's comparison, which is new every time the build is compared. */
async function listChangedSnapshots(
  db: Database,
  buildId: string,
): Promise<{ id: string; name: string }[]> {
  return db
    .select({ id: screenshotDiffs.id, name: screenshotDiffs.name })
    .from(screenshotDiffs)
    .where(
      and(
        eq(screenshotDiffs.buildId, buildId),
        ne(screenshotDiffs.status, 'unchanged'),
        ne(screenshotDiffs.status, 'failed'),
      ),
    )
    .orderBy(screenshotDiffs.name)
}

async function currentDecisions(db: Database, buildId: string) {
  const rows = await db
    .select()
    .from(snapshotReviews)
    .where(and(eq(snapshotReviews.buildId, buildId), isNull(snapshotReviews.supersededAt)))
  return new Map(rows.map((r) => [r.snapshotName, r]))
}

/** A person's approval or rejection of a build with no changes (see `recordSnapshotReviews`). */
async function decideBuildWithoutChanges(
  db: Database,
  build: Build,
  input: recordSnapshotReviews.Input,
): Promise<Decided> {
  const previousStatus = build.reviewStatus
  const deciding = await decidingReview(db, build)
  if (input.seenBuild) {
    const { completedAt: comparison, decision } = input.seenBuild
    const reason = whyLeftOut({
      seen: { comparison, decision },
      now: {
        comparison: build.completedAt?.toISOString() ?? null,
        decision: deciding && { ...deciding, decision: deciding.state },
      },
      deciding: input,
    })
    if (reason) {
      const nameOf = await userNames(db, [deciding?.userId])
      const inForce = deciding && { decision: deciding.state, by: nameOf(deciding.userId) }
      return nothingDecided(build, [{ name: null, reason, decision: inForce ?? null }])
    }
  }
  // Agreeing with a review that was taken over makes it this person's own.
  const confirms = input.userId !== null && deciding?.source === 'rerun'
  if (input.decision === previousStatus && !confirms) return nothingDecided(build)
  const reason = input.decision === 'rejected' ? input.reason || null : null
  const [updated] = await db
    .update(builds)
    .set({ reviewStatus: input.decision })
    .where(eq(builds.id, build.id))
    .returning()
  if (!updated) throw new Error('update returned no row')
  const [written] = await db
    .insert(reviews)
    .values({
      buildId: build.id,
      userId: input.userId,
      state: input.decision,
      source: input.source ?? 'ui',
      reason,
    })
    .returning({ id: reviews.id })
  const [reviewer] = input.userId
    ? await db.select({ name: user.name }).from(user).where(eq(user.id, input.userId))
    : []
  return {
    build: updated,
    changed: input.decision !== previousStatus,
    previousStatus,
    decided: [],
    reviewerName: reviewer?.name ?? null,
    reasons: reason ? [reason] : [],
    insertedIds: [],
    supersededIds: [],
    replacedRefs: [],
    reviewId: written?.id ?? null,
    leftOut: [],
  }
}

/** Approves every changed snapshot of a build the default branch approves on its own. */
export async function approveChangedSnapshots(db: Database, buildId: string): Promise<void> {
  const names = await listChangedSnapshotNames(db, buildId)
  await insertAutomatic(
    db,
    names.map((snapshotName) => ({ buildId, snapshotName, decision: 'approved', source: 'auto' })),
  )
}

/** Writes the decision a build took over (`inheritDecision`), with no person behind it. */
export async function insertInherited(
  db: Database,
  buildId: string,
  inherited: inheritDecision.Result,
): Promise<void> {
  await db.insert(reviews).values({
    buildId,
    state: inherited.status,
    source: 'rerun',
    reason: inherited.reasons.join('\n') || null,
    inheritedFrom: inherited.review,
  })
  await insertAutomatic(
    db,
    inherited.decisions.map((d) => ({ ...d, buildId, source: 'rerun' })),
  )
}

/**
 * Gives builds back the decision they lost to an action that is now undone, by the same rule as for
 * a new build: only if a person's decision still stands and says the same. One that was run again
 * since, or that a person began to decide, is theirs to decide. Resolves to the builds that got it
 * back.
 */
async function giveBack(tx: Database, lost: withdrawInherited.Lost[]): Promise<Build[]> {
  if (lost.length === 0) return []
  const before = new Map(lost.map((l) => [l.buildId, l]))
  const waiting = await tx
    .select()
    .from(builds)
    .where(
      and(
        inArray(builds.id, [...before.keys()]),
        eq(builds.status, 'complete'),
        eq(builds.reviewStatus, 'pending'),
      ),
    )
    .orderBy(builds.number)
    .for('update')
  const restored: Build[] = []
  for (const build of waiting) {
    const had = before.get(build.id)
    if (!had || had.completedAt !== (build.completedAt?.toISOString() ?? null)) continue
    // oxlint-disable-next-line no-await-in-loop -- one transaction, one connection; rarely more than a few
    const own = await currentDecisions(tx, build.id)
    if ([...own.values()].some((d) => d.source !== 'rerun')) continue
    // oxlint-disable-next-line no-await-in-loop
    const inherited = await inheritDecision(tx, build, { again: true })
    if (inherited?.status !== had.status) continue
    // oxlint-disable-next-line no-await-in-loop
    await tx
      .update(snapshotReviews)
      .set({ supersededAt: new Date() })
      .where(and(eq(snapshotReviews.buildId, build.id), isNull(snapshotReviews.supersededAt)))
    // oxlint-disable-next-line no-await-in-loop
    await insertInherited(tx, build.id, inherited)
    // oxlint-disable-next-line no-await-in-loop
    const [updated] = await tx
      .update(builds)
      .set({ reviewStatus: inherited.status })
      .where(eq(builds.id, build.id))
      .returning()
    if (updated) restored.push(updated)
  }
  for (const [branch, build] of new Map(restored.map((b) => [b.branch, b]))) {
    // oxlint-disable-next-line no-await-in-loop -- nearly always one branch
    await refreshTriageProblems(tx, build.projectId, { branch })
  }
  return restored
}

async function insertAutomatic(
  db: Database,
  rows: (typeof snapshotReviews.$inferInsert)[],
): Promise<void> {
  for (const chunk of chunks(rows, SNAPSHOT_REVIEW_CHUNK)) {
    // eslint-disable-next-line no-await-in-loop -- sequential chunks of one logical insert
    await db.insert(snapshotReviews).values(chunk)
  }
}

/**
 * Puts every current decision of a build into history (it is being compared again). Resolves to the
 * other builds that relied on a decision a person made on it, which wait for a person again.
 */
export async function supersedeSnapshotReviews(db: Database, build: Build): Promise<Build[]> {
  const rows = await db
    .update(snapshotReviews)
    .set({ supersededAt: new Date() })
    .where(and(eq(snapshotReviews.buildId, build.id), isNull(snapshotReviews.supersededAt)))
    .returning({ id: snapshotReviews.id, inheritedFrom: snapshotReviews.inheritedFrom })
  const whole = await db
    .select({ id: reviews.id })
    .from(reviews)
    .where(and(eq(reviews.buildId, build.id), isNull(reviews.inheritedFrom)))
  const { withdrawn } = await withdrawFromHeirs(db, build, {
    decisions: rows.filter((row) => row.inheritedFrom === null).map((row) => row.id),
    whole: whole.map((row) => row.id),
  })
  return withdrawn
}

export namespace getBuildReviewSummary {
  export interface Summary {
    /** Changed snapshots with a current approve / reject decision, and those still undecided. */
    approved: number
    rejected: number
    pending: number
    /** Who made the decision that set the build's current status; null for automatic ones. */
    decidedBy: string | null
  }
}

/**
 * How far a build's review has come, for the pull request comment: the current decisions on its
 * changed snapshots, and the name of whoever made the latest approval or rejection.
 */
export async function getBuildReviewSummary(
  db: Database,
  buildId: string,
): Promise<getBuildReviewSummary.Summary> {
  const changed = await listChangedSnapshotNames(db, buildId)
  const current = await currentDecisions(db, buildId)
  let approved = 0
  let rejected = 0
  for (const name of changed) {
    const decision = current.get(name)?.decision
    if (decision === 'approved') approved += 1
    else if (decision === 'rejected') rejected += 1
  }
  const [last] = await db
    .select({ name: user.name })
    .from(reviews)
    .leftJoin(user, eq(user.id, reviews.userId))
    .where(eq(reviews.buildId, buildId))
    .orderBy(desc(reviews.createdAt))
    .limit(1)
  return {
    approved,
    rejected,
    pending: changed.length - approved - rejected,
    decidedBy: last?.name ?? null,
  }
}

/**
 * Takes back what one `recordSnapshotReviews` call did: the decision rows it wrote go into
 * history and the ones it had put there come back as current, with their reasons as they were.
 * Then the build's review status is derived again (`deriveReviewStatus`), or, for a build decided
 * as a whole (no changed snapshots), set back to `previousStatus`. Builds that lost a decision they
 * had taken over (`lost`) get it back if a person's still stands. `stale` is true, and nothing
 * is changed, when something newer decided the same snapshots (or the build) in between.
 */
export async function restoreSnapshotReviews(
  db: Database,
  input: restoreSnapshotReviews.Input,
  addedFlaky?: string[],
): Promise<restoreSnapshotReviews.Result> {
  return db.transaction(async (tx) => {
    await lockDecisions(tx, [input.buildId])
    const ids = input.only ? await idsOf(tx, input, input.only) : input
    const { undoneReview, ...result } = await restoreDecisions(tx, { ...input, ...ids })
    if (!result.stale) {
      const added = await refreshTriageProblems(tx, result.build.projectId, {
        branch: result.build.branch,
      })
      addedFlaky?.push(...added)
    }
    if (result.stale) return { ...result, withdrawn: [], lost: [], kept: [], restored: [] }
    const heirs = await withdrawFromHeirs(tx, result.build, {
      decisions: ids.insertedIds,
      whole: undoneReview ? [undoneReview] : [],
    })
    const restored = await giveBack(tx, input.lost ?? [])
    const again = new Set(restored.map((b) => b.id))
    return {
      ...result,
      ...heirs,
      withdrawn: heirs.withdrawn.filter((b) => !again.has(b.id)),
      restored,
    }
  })
}

/** The rows of an action that are about some of its screenshots. */
async function idsOf(
  tx: Database,
  input: Pick<restoreSnapshotReviews.Input, 'insertedIds' | 'supersededIds'>,
  names: string[],
): Promise<Pick<restoreSnapshotReviews.Input, 'insertedIds' | 'supersededIds'>> {
  const wanted = new Set(names)
  const rows = await tx
    .select({ id: snapshotReviews.id, name: snapshotReviews.snapshotName })
    .from(snapshotReviews)
    .where(inArray(snapshotReviews.id, [...input.insertedIds, ...input.supersededIds]))
  const about = new Set(rows.flatMap((r) => (wanted.has(r.name) ? [r.id] : [])))
  return {
    insertedIds: input.insertedIds.filter((id) => about.has(id)),
    supersededIds: input.supersededIds.filter((id) => about.has(id)),
  }
}

async function restoreDecisions(
  tx: Database,
  input: restoreSnapshotReviews.Input,
): Promise<Restored> {
  const [build] = await tx.select().from(builds).where(eq(builds.id, input.buildId)).for('update')
  assertFound(build, 'Build not found')
  const previousStatus = build.reviewStatus
  // None of the screenshots named is one of the action's.
  if (input.only && input.insertedIds.length === 0) return { stale: true, build, changed: false }
  if (input.insertedIds.length === 0) {
    // A build decided as a whole: its status is the decision.
    if (build.reviewStatus !== input.resultStatus) return { stale: true, build, changed: false }
    const undone = await decidingReview(tx, build)
    // It was run and decided again in between: the same status, but by another review.
    if (input.reviewId && undone?.id !== input.reviewId) {
      return { stale: true, build, changed: false }
    }
    // One that was taken over comes back only while the person's own still stands.
    const all = await tx
      .select()
      .from(reviews)
      .where(eq(reviews.buildId, build.id))
      .orderBy(desc(reviews.createdAt))
    const before = all
      .slice(all.findIndex((r) => r.id === undone?.id) + 1)
      .find((r) => r.state === input.previousStatus)
    let reviewStatus = input.previousStatus
    if (reviewStatus !== 'pending' && before?.source === 'rerun') {
      const from = before.inheritedFrom
      if (from && (await reviewStands(tx, from, reviewStatus))) {
        await tx.insert(reviews).values({
          buildId: build.id,
          state: reviewStatus,
          source: 'rerun',
          reason: before.reason,
          inheritedFrom: from,
        })
      } else reviewStatus = 'pending'
    }
    const [updated] = await tx
      .update(builds)
      .set({ reviewStatus })
      .where(eq(builds.id, build.id))
      .returning()
    return {
      stale: false,
      build: updated ?? build,
      changed: reviewStatus !== previousStatus,
      ...(undone ? { undoneReview: undone.id } : {}),
    }
  }
  const live = await tx
    .select({ id: snapshotReviews.id })
    .from(snapshotReviews)
    .where(
      and(inArray(snapshotReviews.id, input.insertedIds), isNull(snapshotReviews.supersededAt)),
    )
  if (live.length !== input.insertedIds.length) return { stale: true, build, changed: false }
  await tx
    .update(snapshotReviews)
    .set({ supersededAt: new Date() })
    .where(inArray(snapshotReviews.id, input.insertedIds))
  if (input.supersededIds.length > 0) {
    // One that was taken over comes back only while the person's own still stands.
    const before = await tx
      .select()
      .from(snapshotReviews)
      .where(inArray(snapshotReviews.id, input.supersededIds))
    const standing = await standingDecisions(
      tx,
      before.flatMap((d) => (d.inheritedFrom ? [d.inheritedFrom] : [])),
    )
    const back = before.filter(
      (d) => d.source !== 'rerun' || (d.inheritedFrom && standing.has(d.inheritedFrom)),
    )
    if (back.length > 0) {
      await tx
        .update(snapshotReviews)
        .set({ supersededAt: null })
        .where(
          inArray(
            snapshotReviews.id,
            back.map((d) => d.id),
          ),
        )
    }
  }
  // Always from the decisions as they now are, never the status from before the action: someone may
  // have decided other snapshots since without the build's status moving.
  const status = deriveReviewStatus({
    changed: await listChangedSnapshotNames(tx, build.id),
    decisions: new Map(
      [...(await currentDecisions(tx, build.id))].map(([n, c]) => [n, c.decision]),
    ),
  })
  if (status === previousStatus) return { stale: false, build, changed: false }
  const [updated] = await tx
    .update(builds)
    .set({ reviewStatus: status })
    .where(eq(builds.id, build.id))
    .returning()
  return { stale: false, build: updated ?? build, changed: true }
}
export namespace restoreSnapshotReviews {
  export interface Input {
    buildId: string
    insertedIds: string[]
    supersededIds: string[]
    /** Only these screenshots: the others were decided again since, and stay as they are. */
    only?: string[] | undefined
    /**
     * The build's review status before the action, and the one the action left: used only for a
     * build decided as a whole (no `insertedIds`).
     */
    previousStatus: ReviewStatus
    resultStatus: ReviewStatus
    /** The review the action wrote, and what builds lost by it. Records of older releases have neither. */
    reviewId?: string | null
    lost?: withdrawInherited.Lost[]
  }
  export interface Result {
    stale: boolean
    build: Build
    /** True when the build's review status moved. */
    changed: boolean
    /** Builds that had taken over the decision and wait for a person again. */
    withdrawn: Build[]
    lost: withdrawInherited.Lost[]
    /** Builds of the default branch that had, and keep it: the change is already merged. */
    kept: Build[]
    /** Builds that have the decision back that they lost to the action. */
    restored: Build[]
  }
}
