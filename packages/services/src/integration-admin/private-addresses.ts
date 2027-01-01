import { openSecret } from '@circi/core/node'
import { type Database, withAdvisoryLock } from '@circi/db'
import { getSetting, listAllSsoProviders } from '@circi/db/queries'
import {
  listIntegrationsOfKinds,
  setIntegrationAttention,
  setSetting,
} from '@circi/db/repositories'
import { PrivateAddressError, privateHostOf, type outboundFetch } from '@circi/integrations'
import { integrationRegistry, isPrivateServerReason } from '@circi/integrations'

import {
  flagIntegrationAttention,
  notifyConnectionNeedsAttention,
} from '#src/notifications/system-notices.ts'

/**
 * Connections whose server is on a private network the operator hasn't allowed: a GitLab server, a
 * Jira site, a workspace's identity provider. CirCI doesn't call them, so each is marked as needing
 * attention with the setting to change, and its people are told once. Looked at when the server starts,
 * which is when the operator's settings change; a connection that is allowed again is unmarked, and
 * one whose name can't be resolved just then stays as it was.
 */

/** The setting that remembers which identity providers were marked: JSON, provider ID to reason. */
const ISSUERS_KEY = 'private_issuers'

/** The identity providers marked as needing attention, with the reason. */
export async function privateIssuerNotices(db: Database): Promise<Map<string, string>> {
  try {
    const stored: unknown = JSON.parse((await getSetting(db, ISSUERS_KEY)) ?? '{}')
    return new Map(
      Object.entries(typeof stored === 'object' && stored ? stored : {}).map(([id, reason]) => [
        id,
        String(reason),
      ]),
    )
  } catch {
    return new Map()
  }
}

export namespace checkPrivateConnections {
  export interface Options extends outboundFetch.Options {
    authSecret: string
  }
  /** A connection the server doesn't call now. */
  export interface Found {
    kind: string
    name: string
    workspaceId: string
    host: string
  }
}

export async function checkPrivateConnections(
  db: Database,
  options: checkPrivateConnections.Options,
): Promise<checkPrivateConnections.Found[]> {
  return [...(await checkIntegrations(db, options)), ...(await checkIssuers(db, options))]
}

async function checkIntegrations(db: Database, options: checkPrivateConnections.Options) {
  const found: checkPrivateConnections.Found[] = []
  const typed = integrationRegistry.all().filter((d) => 'serverAddress' in d)
  const rows = await listIntegrationsOfKinds(
    db,
    typed.map((d) => d.id),
  )
  for (const row of rows) {
    const credentials = row.encryptedCredentials
      ? openSecret(options.authSecret, row.encryptedCredentials)
      : undefined
    const address = credentials
      ? integrationRegistry.get(row.kind)?.serverAddress?.(credentials)
      : undefined
    if (!address) continue
    // oxlint-disable-next-line no-await-in-loop -- a handful of connections, at start
    const host = await hostRefused(address, options)
    if (host) {
      found.push({ kind: row.kind, name: row.displayName, workspaceId: row.workspaceId, host })
      const reason = new PrivateAddressError(host).message
      // oxlint-disable-next-line no-await-in-loop
      await db.transaction((tx) => flagIntegrationAttention(tx, row.id, reason))
    } else if (
      host === null &&
      row.needsAttention &&
      isPrivateServerReason(row.needsAttentionReason)
    ) {
      // oxlint-disable-next-line no-await-in-loop
      await db.transaction((tx) => setIntegrationAttention(tx, row.id, null))
    }
  }
  return found
}

async function checkIssuers(db: Database, options: checkPrivateConnections.Options) {
  const found: checkPrivateConnections.Found[] = []
  const unresolved = new Set<string>()
  for (const provider of await listAllSsoProviders(db)) {
    const { workspaceId } = provider
    if (!workspaceId) continue
    // oxlint-disable-next-line no-await-in-loop -- a handful of providers, at start
    const host = await hostRefused(provider.issuer, options)
    if (host) found.push({ kind: 'sso', name: provider.providerId, workspaceId, host })
    else if (host === undefined) unresolved.add(provider.providerId)
  }
  // One server process at a time, so that each sees what the one before it marked.
  await withAdvisoryLock(db, ISSUERS_KEY, async (tx) => {
    const known = await privateIssuerNotices(tx)
    const marked = new Map([...known].filter(([id]) => unresolved.has(id)))
    for (const { name, host } of found) marked.set(name, new PrivateAddressError(host).message)
    if (known.size > 0 || marked.size > 0) {
      await setSetting(tx, ISSUERS_KEY, JSON.stringify(Object.fromEntries(marked)))
    }
    for (const provider of found) {
      const reason = marked.get(provider.name)
      if (known.has(provider.name) || !reason) continue
      // oxlint-disable-next-line no-await-in-loop -- one transaction, one connection
      await notifyConnectionNeedsAttention(tx, {
        workspaceId: provider.workspaceId,
        integrationId: null,
        kind: 'sso',
        name: 'Single sign-on',
        reason,
      })
    }
  })
  return found
}

/** The host the server doesn't call, null when it does, undefined when that can't be told now. */
async function hostRefused(
  address: string,
  options: outboundFetch.Options,
): Promise<string | null | undefined> {
  try {
    return (await privateHostOf(address, options)) ?? null
  } catch {
    return undefined
  }
}
