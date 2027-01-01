import type { Database } from '@circi/db'
import { type IntegrationRegistry, integrationRegistry } from '@circi/integrations'
import { type ProviderRegistry } from '@circi/integrations/git'
import {
  claimWebhookDelivery,
  handleGitEvents,
  handleOwnWebhook,
  handleSharedWebhook,
  HostUnreadError,
  readWebhookSecret,
  releaseWebhookDelivery,
} from '@circi/services'
import type {
  FastifyBaseLogger,
  FastifyPluginAsync,
  FastifyReply,
  FastifyRequest,
  RouteHandlerMethod,
} from 'fastify'
import { z } from 'zod'

import { integrationContext } from '#composition/integration-context.ts'
import type { Deps as HttpDeps } from '#http/lib/deps.ts'
import { parse } from '#http/lib/validation.ts'

/**
 * What a git host tells CirCI, at one of two addresses:
 *
 * - `POST /webhooks/:kind/:integration` for a host whose webhook people add by hand
 *   (`webhook.perIntegration`): each integration has its own address and secret, and speaks for its
 *   own projects;
 * - `POST /webhooks/:kind` for a host with one webhook for the instance (an App). Webhooks from
 *   before integrations had their own address arrive here too; see `handleSharedWebhook` in
 *   `@circi/services` for what they can still do.
 *
 * Both also under `/api/integrations/:kind/webhook`. The definition's `git` capability verifies the
 * delivery (signature or token) and turns it into normalised events; `handleGitEvents` in
 * `@circi/services` is the one handler for all hosts.
 *
 * Deliveries are verified before anything is read, handled once per delivery id, and acted on only
 * for host accounts that a CirCI member of the project's workspace linked to their sign-in.
 */

export namespace integrationWebhookRoutes {
  export interface Deps {
    db: Database
    /** The instance secret: opens connections' credentials and webhook secrets. */
    authSecret: string
    publicOrigin: string
    /** Instance settings of the integrations (an App's own credentials) and a replaceable `fetch`. */
    integrations?: HttpDeps.IntegrationsOption | undefined
    /** Stands in for the git host adapters by connection kind (tests). */
    providers?: ProviderRegistry<object> | undefined
    webhookAllowPrivate?: boolean | undefined
    logger: FastifyBaseLogger
  }
}

const params = z.object({ kind: z.string() })
const integrationParams = params.extend({ integration: z.uuid() })

const bodyOf = (req: FastifyRequest) => (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0))

export const integrationWebhookRoutes: FastifyPluginAsync<integrationWebhookRoutes.Deps> = async (
  app,
  deps,
) => {
  // The signature covers the exact bytes, so keep them: parse JSON only after verifying.
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, done) => {
    done(null, body)
  })
  const registry: IntegrationRegistry = deps.integrations?.registry ?? integrationRegistry
  const ctx = integrationContext(deps)

  /** The git host a delivery is for, or undefined when this instance has none by that name. */
  const hostOf = (kind: string) => {
    const definition = registry.get(kind)
    const git = definition?.capabilities.git
    const provider = ctx ? git?.provider(ctx) : undefined
    return definition && git && ctx && provider ? { definition, git, ctx, provider } : undefined
  }

  /** Handles a verified delivery once: `scope` keeps the IDs of different senders apart. */
  async function handleOnce(
    req: FastifyRequest,
    reply: FastifyReply,
    host: NonNullable<ReturnType<typeof hostOf>>,
    scope: string,
    handle: (input: handleGitEvents.Input) => Promise<void>,
  ) {
    const { definition, git } = host
    const raw = bodyOf(req)
    const id = git.webhook.deliveryId(req.headers, raw)
    if (!id) return reply.code(400).send({ error: 'Missing delivery ID' })
    const delivery = `${scope}${id}`
    if (!(await claimWebhookDelivery(deps.db, delivery))) return { ok: true, duplicate: true }

    let payload: Record<string, unknown>
    try {
      const parsed: unknown = JSON.parse(raw.toString('utf8'))
      payload = typeof parsed === 'object' && parsed !== null ? { ...parsed } : {}
    } catch {
      return reply.code(400).send({ error: 'Not JSON' })
    }
    try {
      const events = git.webhook.events(req.headers, payload)
      await handle({ definition, ctx: host.ctx, events, log: req.log })
    } catch (err) {
      if (err instanceof HostUnreadError) {
        await releaseWebhookDelivery(deps.db, delivery)
        return reply.code(503).send({ error: `${err.message}; send this again later` })
      }
      // Acknowledge anyway: the host would only redeliver the same thing.
      req.log.error({ err, kind: definition.id, delivery }, 'git webhook handling failed')
    }
    return { ok: true }
  }

  const receive: RouteHandlerMethod = async (req, reply) => {
    const host = hostOf(parse(params, req.params).kind)
    if (!host) return reply.code(404).send({ error: 'No such git host' })
    if (!host.provider.verifyWebhook(bodyOf(req), req.headers)) {
      return reply.code(401).send({ error: 'Bad signature' })
    }
    const handler = host.git.webhook.perIntegration ? handleSharedWebhook : handleGitEvents
    return handleOnce(req, reply, host, '', (input) => handler(deps.db, input))
  }

  const receiveForIntegration: RouteHandlerMethod = async (req, reply) => {
    const { kind, integration: integrationId } = parse(integrationParams, req.params)
    const host = hostOf(kind)
    const webhook = host?.git.webhook.perIntegration
    if (!host || !webhook) return reply.code(404).send({ error: 'No such webhook' })
    const secret = await readWebhookSecret(deps.db, {
      integrationId,
      kind,
      authSecret: deps.authSecret,
    })
    if (!secret || !webhook.verify(secret, bodyOf(req), req.headers)) {
      return reply.code(401).send({ error: 'Bad signature' })
    }
    return handleOnce(req, reply, host, `${integrationId}/`, (input) =>
      handleOwnWebhook(deps.db, { ...input, integrationId }),
    )
  }

  app.post('/api/integrations/:kind/webhook/:integration', receiveForIntegration)
  app.post('/webhooks/:kind/:integration', receiveForIntegration)
  app.post('/api/integrations/:kind/webhook', receive)
  app.post('/webhooks/:kind', receive)
}
