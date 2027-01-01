import { ALLOWED_HOSTS_SETTING } from '@circi/core/node'

import { outboundFetch, PrivateAddressError } from './outbound-fetch.ts'
import type { IntegrationDefinition } from './sdk/definition.ts'
import { InvalidInputError } from './sdk/errors.ts'

/** The account's server is on a private network the operator hasn't allowed; the message names the setting. */
export class PrivateServerError extends InvalidInputError {}

/** Whether a connection's "needs attention" reason is that one. */
export const isPrivateServerReason = (reason: string | null): boolean =>
  reason?.includes(ALLOWED_HOSTS_SETTING) ?? false

/** The reason to flag a connection whose server may not be called, or null for any other error. */
export const privateServerAttention = (err: unknown): string | null =>
  err instanceof PrivateServerError ? err.message : null

/**
 * What a definition whose address people type in calls it with: `outboundFetch` by the instance's
 * rules, its refusal turned into an integration's error.
 */
export function typedAddressFetch(ctx: IntegrationDefinition.Context): typeof fetch {
  if (ctx.fetch) return ctx.fetch
  const call = outboundFetch({
    allowPrivate: ctx.allowPrivateAddresses === true || ctx.config.allowPrivateAddresses === true,
  })
  return async (input, init) => {
    try {
      return await call(input, init)
    } catch (err) {
      if (err instanceof PrivateAddressError) {
        throw new PrivateServerError(err.message, { cause: err })
      }
      throw err
    }
  }
}
