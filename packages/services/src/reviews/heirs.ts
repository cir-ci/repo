import type { Build, Database } from '@circi/db'
import { queueGitNotify, queueWebhookEvent } from '@circi/db/queue'
import { integrationRegistry } from '@circi/integrations'

import { emitBuildLive } from '#src/live/index.ts'

/**
 * Tells everyone about builds whose status followed another build's: they wait for a person again
 * because the decision they had taken over was changed or undone (a merge must not go on under
 * their old check), or have it back because that was undone.
 */
export async function announceHeirs(tx: Database, heirs: readonly Build[]): Promise<void> {
  for (const build of heirs) {
    // eslint-disable-next-line no-await-in-loop -- one transaction, one connection
    await queueWebhookEvent(tx, {
      build,
      event: 'build.reviewed',
      ...(build.reviewStatus === 'pending'
        ? {}
        : { review: { state: build.reviewStatus, source: 'rerun', userName: null } }),
    })
    // eslint-disable-next-line no-await-in-loop
    await queueGitNotify(tx, build, integrationRegistry.gitKinds())
    // eslint-disable-next-line no-await-in-loop
    await emitBuildLive(tx, 'review.changed', build)
  }
}
