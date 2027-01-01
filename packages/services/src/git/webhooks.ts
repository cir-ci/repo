import { randomBytes } from 'node:crypto'

import { openSecret, sealSecret } from '@circi/core/node'
import { type Database } from '@circi/db'
import { findGitProjects } from '@circi/db/queue'
import {
  getSealedWebhookSecret,
  noteWebhookUse,
  setSealedWebhookSecret,
} from '@circi/db/repositories'
import type { IntegrationDefinition } from '@circi/integrations'
import { ProviderApiError } from '@circi/integrations/git'

import { claimWebhookDelivery } from '#src/integration-admin/webhook-delivery.ts'
import { flagIntegrationAttention } from '#src/notifications/system-notices.ts'

import { handleGitEvents } from './events.ts'

/**
 * The webhooks of git hosts where people add them by hand (GitLab, Bitbucket). Every integration has
 * an address and a random secret of its own, and a delivery there speaks for that integration's
 * projects only.
 *
 * Before that, all integrations of a kind shared one address and one secret. Webhooks set up then
 * keep working until they are changed, repository by repository. What one reports is read from the
 * host with the integration's own credentials, and the host's version is what counts.
 */

const opened = (authSecret: string, sealed: string | null): string | undefined => {
  if (sealed === null) return undefined
  try {
    return openSecret(authSecret, sealed)
  } catch {
    // Sealed with an instance secret that has been replaced since.
    return undefined
  }
}

/** The secret of the integration's own webhook address, or undefined when it has none (yet). */
export async function readWebhookSecret(
  db: Database,
  input: { integrationId: string; kind: string; authSecret: string },
): Promise<string | undefined> {
  const stored = await getSealedWebhookSecret(db, input)
  return stored && opened(input.authSecret, stored.encryptedWebhookSecret)
}

/** The same secret for someone who may see it: made the first time, the same one from then on. */
export async function ensureWebhookSecret(
  db: Database,
  input: { integrationId: string; kind: string; authSecret: string },
): Promise<string | undefined> {
  const stored = await getSealedWebhookSecret(db, input)
  if (!stored) return undefined
  const current = opened(input.authSecret, stored.encryptedWebhookSecret)
  if (current) return current
  const sealed = await db.transaction((tx) =>
    setSealedWebhookSecret(tx, {
      integrationId: input.integrationId,
      sealed: sealSecret(input.authSecret, randomBytes(32).toString('hex')),
      replacing: stored.encryptedWebhookSecret,
    }),
  )
  return opened(input.authSecret, sealed)
}

/**
 * Acts on events for one integration's projects. A command counts once however many webhooks report
 * it: a repository may have its old webhook and its new one for a while.
 */
async function handleFor(db: Database, integrationId: string, input: handleGitEvents.Input) {
  const events: IntegrationDefinition.GitEvent[] = []
  for (const event of input.events) {
    if (event.type === 'command' && event.commentId) {
      const comment = `${event.repo.ref.toLowerCase()}#${event.number}:${event.commentId}`
      const claim = `${input.definition.id}:${integrationId}:command:${comment}`
      // oxlint-disable-next-line no-await-in-loop -- a delivery has one event, or none
      if (!(await claimWebhookDelivery(db, claim))) continue
    }
    events.push(event)
  }
  await handleGitEvents(db, { ...input, events, integrationId })
}

/** A verified delivery to an integration's own address. */
export async function handleOwnWebhook(
  db: Database,
  input: handleGitEvents.Input & { integrationId: string },
): Promise<void> {
  for (const event of input.events) {
    if (!('repo' in event) || !event.repo) continue
    const repoRef = event.repo.ref
    // oxlint-disable-next-line no-await-in-loop -- a delivery has one event, or none
    await db.transaction((tx) =>
      noteWebhookUse(tx, { integrationId: input.integrationId, repoRef, address: 'own' }),
    )
  }
  await handleFor(db, input.integrationId, input)
}

/** Why a host that refuses to be read (not just for now) needs a person, or null for any other failure. */
function refusedToRead(name: string, err: unknown): string | null {
  if (!(err instanceof ProviderApiError)) return null
  const { status } = err
  if (status < 400 || status >= 500 || status === 408 || status === 425 || status === 429)
    return null
  return `${name} refused to show CirCI a pull request or comment (${status}). Check that the token can read them, or give the repository's webhook this integration's own address.`
}

/** The host didn't say what a delivery is about; the same delivery may work later. */
export class HostUnreadError extends Error {
  constructor(name: string) {
    super(`${name} didn't answer`)
    this.name = 'HostUnreadError'
  }
}

/** A delivery to the address all integrations of a kind shared: what it is about is read from the host. */
export async function handleSharedWebhook(
  db: Database,
  input: handleGitEvents.Input,
): Promise<void> {
  const { definition, ctx, log } = input
  const kind = definition.id
  const webhook = definition.capabilities.git?.webhook.perIntegration
  if (!webhook) return
  let unread = false
  for (const event of input.events) {
    if (event.type !== 'command' && event.type !== 'pull_request') continue
    // oxlint-disable-next-line no-await-in-loop -- a delivery has one event, or none
    const projects = await findGitProjects(db, kind, event.repo.connection, event.repo.ref)
    const waiting = new Map(
      projects.filter((p) => !p.hasOwnWebhook).map((p) => [p.integrationId, p] as const),
    )
    for (const [integrationId, project] of waiting) {
      const credentials = opened(ctx.authSecret, project.encryptedCredentials)
      if (!credentials) continue
      let confirmed: IntegrationDefinition.GitEvent | null
      try {
        // oxlint-disable-next-line no-await-in-loop -- one repository rarely feeds several integrations
        confirmed = await webhook.confirm(
          event,
          { externalId: project.externalId, credentials },
          ctx,
        )
      } catch (err) {
        log.warn(
          { err, integrationId },
          `could not read from ${definition.name} what a webhook reported`,
        )
        const reason = definition.needsAttention(err) ?? refusedToRead(definition.name, err)
        if (reason) {
          // oxlint-disable-next-line no-await-in-loop
          await db.transaction((tx) => flagIntegrationAttention(tx, integrationId, reason))
        }
        // Anything else may pass, so the delivery is worth another try.
        unread ||= !reason
        continue
      }
      if (!confirmed) {
        log.info({ integrationId }, `${definition.name} doesn't have what a webhook reported`)
        continue
      }
      // oxlint-disable-next-line no-await-in-loop
      await db.transaction((tx) =>
        noteWebhookUse(tx, { integrationId, repoRef: event.repo.ref, address: 'shared' }),
      )
      // oxlint-disable-next-line no-await-in-loop
      await handleFor(db, integrationId, { ...input, events: [confirmed] })
    }
  }
  if (unread) throw new HostUnreadError(definition.name)
}
