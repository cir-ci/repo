import type { Integration } from '@circi/api'
import type { IntegrationLink } from '@circi/db/queries'
import type { IntegrationDefinition } from '@circi/integrations'

/** A target as the dashboard gets it. */
export function wireTarget(t: IntegrationDefinition.Target): Integration.Target {
  const out: Integration.Target = { id: t.id, name: t.name }
  if (t.label) out.label = t.label
  return out
}

/** A link as the dashboard gets it. */
export const wireLink = (l: IntegrationLink.Row): Integration.Link => ({
  id: l.id,
  subject: l.subject ?? '',
  ref: l.externalRef,
  url: l.url,
  title: l.title,
  source: l.payload.source === 'auto' ? 'auto' : 'manual',
  createdAt: l.createdAt.toISOString(),
})

/** Whether every integration of the kind has a webhook address and secret of its own. */
export const hasOwnWebhook = (definition: IntegrationDefinition): boolean =>
  definition.capabilities.git?.webhook.perIntegration !== undefined

/**
 * The address a git host calls, and the secret to put on it (given only for owners and admins; a
 * host whose secret is configured elsewhere has none to show). Null for an integration with no webhook.
 */
export function webhookOf(
  definition: IntegrationDefinition,
  integrationId: string,
  publicOrigin: string,
  secret: string | undefined,
): Integration.MappingPage['webhook'] {
  if (!definition.capabilities.git) return null
  const shared = `${publicOrigin}/webhooks/${definition.id}`
  return {
    url: hasOwnWebhook(definition) ? `${shared}/${integrationId}` : shared,
    secret: secret ?? null,
  }
}
