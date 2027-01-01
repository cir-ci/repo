import { canRerun, type FlakyDecision } from '@circi/core'
import { and, eq, inArray } from 'drizzle-orm'

import { type BuildConclusion, builds, type BuildStatus, reviews } from '#schema/index.ts'
import type { Database } from '#src/client.ts'
import { assertFound, UploadIncompleteError } from '#src/errors.ts'
import type { Build } from '#src/types.ts'

import { decidedByAPerson, inheritDecision, lockDecisions } from './inherited-decisions.ts'
import { approveChangedSnapshots, insertInherited, supersedeSnapshotReviews } from './reviews.ts'
import { refreshTriageProblems } from './triage-problems.ts'

/** Recording how a build ended, and resetting it for another run. */

/**
 * Records a processed build's outcome. `approval` says who may decide it at once: the project, for a
 * change on the default branch (recorded as an `auto` review, so it becomes the next baseline), or
 * a person's earlier decision, taken over by the rule in `inherited-decisions.ts`. Data only:
 * announcing the result is `completeBuild` in `@circi/services`.
 */
export async function setBuildResult(
  db: Database,
  build: Build,
  result: setBuildResult.Input,
  addedFlaky?: string[],
): Promise<Build> {
  return db.transaction(async (tx) => {
    await lockDecisions(tx, [build.id])
    const inherited = result.approval === 'inherit' ? await inheritDecision(tx, build) : undefined
    const reviewStatus = result.approval === 'default-branch' ? 'approved' : inherited?.status
    await tx
      .update(builds)
      .set({
        status: 'complete',
        conclusion: result.conclusion,
        completedAt: new Date(),
        errorMessage: null,
        flakyDecision: result.flakyDecision ?? null,
        ...(reviewStatus ? { reviewStatus } : {}),
      })
      .where(eq(builds.id, build.id))
    if (inherited) {
      await insertInherited(tx, build.id, inherited)
    } else if (result.approval === 'default-branch') {
      await tx.insert(reviews).values({ buildId: build.id, state: 'approved', source: 'auto' })
      await approveChangedSnapshots(tx, build.id)
    }
    const [done] = await tx.select().from(builds).where(eq(builds.id, build.id))
    assertFound(done, 'Build not found')
    const added = await refreshTriageProblems(tx, done.projectId, { branch: done.branch })
    addedFlaky?.push(...added)
    return done
  })
}

export namespace setBuildResult {
  export type Approval = Input['approval']
  export interface Input {
    conclusion: BuildConclusion
    /** The flaky set the merge gate used (`buildFlakyDecision`), kept so later answers can't drift. */
    flakyDecision?: FlakyDecision
    /**
     * How the build may start out decided without anyone clicking: `default-branch` approves it,
     * `inherit` takes over a person's decision on the same comparison if there is one.
     */
    approval: 'none' | 'default-branch' | 'inherit'
  }
}

/**
 * Marks a build as failed; returns it, or nothing if it no longer exists or has moved on: only a
 * build still in one of the `from` states (default: any unfinished one) is changed, so a failure
 * that arrives late never overwrites a build that finished in the meantime.
 */
export async function setBuildError(
  db: Database,
  buildId: string,
  message: string,
  addedFlaky?: string[],
  from: readonly BuildStatus[] = ['pending', 'uploading', 'processing'],
): Promise<Build | undefined> {
  const [failed] = await db
    .update(builds)
    .set({ status: 'error', errorMessage: message.slice(0, 2000), completedAt: new Date() })
    .where(and(eq(builds.id, buildId), inArray(builds.status, [...from])))
    .returning()
  if (failed) {
    const added = await refreshTriageProblems(db, failed.projectId, { branch: failed.branch })
    addedFlaky?.push(...added)
  }
  return failed
}

/**
 * Puts a finished build back to `processing` with no decision, so it can be diffed again
 * (e.g. after changing the diff threshold). A build whose upload never finished is refused
 * (`UploadIncompleteError`): only part of its screenshots are there. Data only: queueing the job is
 * `requeueBuild` in `@circi/services`.
 */
export async function resetBuild(
  db: Database,
  buildId: string,
  addedFlaky?: string[],
): Promise<resetBuild.Result> {
  await lockDecisions(db, [buildId])
  const [build] = await db.select().from(builds).where(eq(builds.id, buildId)).for('update')
  if (build?.status === 'error' && !canRerun(build)) throw new UploadIncompleteError(build.number)
  const decided = build !== undefined && build.reviewStatus !== 'pending'
  const undecided = decided && (await decidedByAPerson(db, [buildId])).has(buildId)
  const [updated] = await db
    .update(builds)
    .set({
      status: 'processing',
      conclusion: null,
      reviewStatus: 'pending',
      completedAt: null,
      errorMessage: null,
      flakyDecision: null,
    })
    .where(and(eq(builds.id, buildId), inArray(builds.status, ['complete', 'error'])))
    .returning()
  assertFound(updated, 'Build not found, or still processing')
  const withdrawn = await supersedeSnapshotReviews(db, updated)
  const added = await refreshTriageProblems(db, updated.projectId, { branch: updated.branch })
  addedFlaky?.push(...added)
  return { build: updated, withdrawn, undecided }
}

export namespace resetBuild {
  export interface Result {
    build: Build
    /** Other builds that relied on its decision, and wait for a person again. */
    withdrawn: Build[]
    /** A person had decided this build: that no longer counts, and they are asked again. */
    undecided: boolean
  }
}
