import type { Database } from '@circi/db'
import { listStaleChecks, queueGitNotify, STALE_CHECK_VARIANT } from '@circi/db/queue'
import { integrationRegistry } from '@circi/integrations'

/**
 * The periodic look for merge checks that fell behind: queues a `git-notify` job for every build
 * whose check doesn't show its current state and that no job is about to update (its attempts all
 * failed while the git host was down). Resolves to how many it queued.
 */
export async function refreshStaleChecks(
  db: Database,
  options: { now?: Date } = {},
): Promise<number> {
  const kinds = integrationRegistry.gitKinds()
  const stale = await listStaleChecks(db, kinds, options)
  if (stale.length === 0) return 0
  await db.transaction(async (tx) => {
    for (const build of stale) {
      // eslint-disable-next-line no-await-in-loop -- one transaction, at most a hundred
      await queueGitNotify(tx, build, kinds, STALE_CHECK_VARIANT)
    }
  })
  return stale.length
}
