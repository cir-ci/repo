import { createHmac } from 'node:crypto'

import type { IntegrationDefinition } from '#src/sdk/definition.ts'
import {
  IntegrationError,
  IntegrationNotFoundError,
  IntegrationUnreachableError,
  InvalidCredentialsError,
  InvalidInputError,
} from '#src/sdk/errors.ts'

import { isConnectionRevoked, ProviderApiError } from './provider.ts'

/** What the git host definitions share: payload reading, webhook secrets, error mapping. */

/** A string or number field as a string. */
export const str = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : undefined

/** Whether a host's ID is a plain number in its one spelling, so it can stand in an address. */
export const isId = (value: string | undefined): value is string =>
  value !== undefined && /^[1-9]\d*$/.test(value)

/** `needsAttention` of a host whose revoked connection is flagged with one fixed message. */
export const revokedAttention =
  (message: string) =>
  (err: unknown): string | null =>
    isConnectionRevoked(err) ? message : null

/**
 * The webhook secret all integrations of a kind shared before each had its own: derived from the
 * instance secret. Webhooks set up with it keep working until they are changed to the integration's
 * own address, but what they say is read from the host (`PerIntegrationWebhook.confirm`).
 */
export const derivedWebhookSecret = (authSecret: string, kind: string): string =>
  createHmac('sha256', authSecret).update(`circi:${kind}-webhook`).digest('hex')

/** How old a comment may be for a command in it to count when the shared webhook address reports it. */
const RECENT_COMMAND_MS = 15 * 60_000

/** Whether a host's timestamp is recent, allowing for clocks that differ. */
export function isRecent(at: unknown, now = Date.now()): boolean {
  const time = typeof at === 'string' ? Date.parse(at) : Number.NaN
  return Math.abs(now - time) <= RECENT_COMMAND_MS
}

/** What a host answers for something it doesn't have (or the token may not see) is null. */
export async function orNullWhenMissing<T>(read: Promise<T>): Promise<T | null> {
  try {
    return await read
  } catch (err) {
    if (err instanceof ProviderApiError && err.status === 404) return null
    throw err
  }
}

/**
 * The adapter a test stood in for the host (`Context.gitProviders`), typed as the real one: the
 * stub has only the methods the test's code path calls, which is the point of a fake at the edge.
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- the caller names the adapter the stub stands for
export function stubbed<T extends object>(
  ctx: IntegrationDefinition.Context,
  kind: string,
): T | undefined {
  const stub = ctx.gitProviders?.[kind]
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a fake of the host's edge, by design
  return stub ? (stub as T) : undefined
}

/**
 * How a failed call that proves a token or installation maps to what the connect form answers:
 * the host refusing it (400, or 404 for a missing installation), the person pointing it at something
 * it cannot read (400 with the host's reason), or the host not answering (502).
 */
export function connectFailure(
  host: string,
  err: unknown,
  messages: { revoked: string; forbidden?: string; notFound?: string; revokedIsNotFound?: true },
): Error {
  if (err instanceof IntegrationError) return err
  if (isConnectionRevoked(err)) {
    return messages.revokedIsNotFound
      ? new IntegrationNotFoundError(messages.revoked, { cause: err })
      : new InvalidCredentialsError(messages.revoked, { cause: err })
  }
  if (err instanceof ProviderApiError) {
    if (err.status === 403 && messages.forbidden) {
      return new InvalidInputError(messages.forbidden, { cause: err })
    }
    if (err.status === 404 && messages.notFound) {
      return new InvalidInputError(messages.notFound, { cause: err })
    }
  }
  return new IntegrationUnreachableError(`${host} didn't answer; try again shortly`, {
    cause: err,
  })
}
