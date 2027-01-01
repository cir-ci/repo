import { setupCode } from '@circi/auth'
import type { Config } from '@circi/config'
import { type Database } from '@circi/db'
import { countUsers, publicUrlChecklist } from '@circi/db/queries'
import { recordPublicUrl } from '@circi/db/repositories'
import { checkPrivateConnections } from '@circi/services'
import type { Logger } from 'pino'

/**
 * Marks the connections this server doesn't call because they are on a private network, tells their
 * people, and names them in the log. In the background: names are looked up, which can take a while.
 */
export async function announcePrivateConnections(rt: {
  db: { db: Database }
  config: Pick<Config, 'authSecret' | 'webhookAllowPrivate'>
  logger: Logger
}): Promise<void> {
  const { db, config, logger } = rt
  try {
    const found = await checkPrivateConnections(db.db, {
      authSecret: config.authSecret,
      allowPrivate: config.webhookAllowPrivate,
    })
    for (const { kind, name, workspaceId, host } of found) {
      logger.warn(
        { kind, name, workspaceId, host },
        `${name} is on a private network, so CirCI doesn't call it. To allow it, add ${host} to WEBHOOK_ALLOWED_PRIVATE_HOSTS and restart.`,
      )
    }
  } catch (err) {
    logger.warn({ err }, 'could not look for connections on private networks')
  }
}

/** What to tell the operator once the database is ready (and migrated). */
export async function announceStartup(
  rt: { db: { db: Database }; config: Pick<Config, 'publicUrl' | 'authSecret'>; logger: Logger },
  options: { http: boolean },
): Promise<void> {
  const { db, config, logger } = rt
  const moved = await recordPublicUrl(db.db, config.publicUrl.origin)
  if (moved) {
    logger.warn(
      { from: moved.from, to: moved.to, checklist: publicUrlChecklist(moved) },
      `The dashboard address changed from ${moved.from} to ${moved.to}. Finish the address-change checklist.`,
    )
  }
  if (options.http && (await countUsers(db.db)) === 0) {
    logger.warn(
      `No accounts yet. Open ${config.publicUrl.origin} and set up CirCI with the setup code ${setupCode(config.authSecret)}`,
    )
  }
}
