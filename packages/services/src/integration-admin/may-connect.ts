import { ForbiddenError } from '@circi/core'
import { type Database } from '@circi/db'
import { findIntegrationByExternalId, listLinkedAccountIds } from '@circi/db/repositories'
import type { IntegrationDefinition } from '@circi/integrations'

/** Who connects an integration; `operator` is someone with a shell on the server. */
export type Connector = { userId: string; instanceAdmin: boolean } | 'operator'

/**
 * Throws `ForbiddenError` when the person may not connect this account to the workspace. It only
 * concerns definitions with `isAdministeredBy`, whose app is the instance's own: instance admins
 * run that app, so they may connect any of its accounts; anyone else must administer the account on
 * the provider. Connecting again what the workspace has already is always fine.
 */
export async function assertMayConnect(
  db: Database,
  input: {
    workspaceId: string
    definition: IntegrationDefinition
    externalId: string
    by: Connector
    ctx: IntegrationDefinition.Context
  },
): Promise<void> {
  const { definition, externalId, by, workspaceId } = input
  if (!definition.isAdministeredBy || by === 'operator' || by.instanceAdmin) return
  if (await findIntegrationByExternalId(db, workspaceId, definition.id, externalId)) return
  const accounts = await listLinkedAccountIds(db, by.userId, definition.id)
  if (accounts.length > 0 && (await definition.isAdministeredBy(externalId, accounts, input.ctx))) {
    return
  }
  throw new ForbiddenError(
    `Only someone who administers that ${definition.name} account can connect it. Link your ${definition.name} account under Account and sessions, or ask an instance admin to connect it.`,
  )
}
