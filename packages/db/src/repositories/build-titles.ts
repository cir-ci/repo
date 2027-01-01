import { and, desc, eq, isNotNull, sql } from 'drizzle-orm'

import { builds } from '#schema/index.ts'
import type { Database } from '#src/client.ts'

/** The titles the git host gives pull requests, kept on their builds. */

interface PullRequest {
  projectId: string
  prNumber: number
}

/**
 * The title the git host last told for a pull request, from the builds that have it. Never one CI
 * claimed: whoever uploads chooses the pull request number. Inside a transaction it also waits for
 * `setPullRequestTitle`, so a build made at the same moment doesn't miss the title.
 */
export async function hostPrTitle(
  tx: Database,
  pr: PullRequest,
): Promise<{ title: string; updatedAt: Date } | undefined> {
  const key = `pr-title:${pr.projectId}:${pr.prNumber}`
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`)
  const [row] = await tx
    .select({ title: builds.prTitle, updatedAt: builds.prTitleUpdatedAt })
    .from(builds)
    .where(
      and(
        eq(builds.projectId, pr.projectId),
        eq(builds.prNumber, pr.prNumber),
        isNotNull(builds.prTitleUpdatedAt),
      ),
    )
    .orderBy(desc(builds.prTitleUpdatedAt), desc(builds.number))
    .limit(1)
  return row?.title && row.updatedAt ? { title: row.title, updatedAt: row.updatedAt } : undefined
}

/**
 * Sets the title the git host reports on every build of a pull request. A report older than the
 * last one only brings that last title to builds that missed it; one without a time counts as the
 * oldest. Returns the builds whose title changed, so the caller can tell the dashboard. Call it in
 * a transaction.
 */
export async function setPullRequestTitle(
  tx: Database,
  input: PullRequest & { title: string; updatedAt: Date | null },
): Promise<{ projectId: string; number: number }[]> {
  const last = await hostPrTitle(tx, input)
  const report = { title: input.title, updatedAt: input.updatedAt ?? new Date(0) }
  const { title, updatedAt } = last && last.updatedAt > report.updatedAt ? last : report
  const ofPullRequest = and(
    eq(builds.projectId, input.projectId),
    eq(builds.prNumber, input.prNumber),
  )
  const changed = await tx
    .update(builds)
    .set({ prTitle: title, prTitleUpdatedAt: updatedAt })
    .where(and(ofPullRequest, sql`${builds.prTitle} is distinct from ${title}`))
    .returning({ projectId: builds.projectId, number: builds.number })
  await tx
    .update(builds)
    .set({ prTitleUpdatedAt: updatedAt })
    .where(
      and(
        ofPullRequest,
        sql`${builds.prTitleUpdatedAt} is distinct from ${updatedAt.toISOString()}::timestamptz`,
      ),
    )
  return changed
}
