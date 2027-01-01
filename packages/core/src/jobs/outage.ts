/**
 * Whether a job failed because something it needs is down (a git host, storage, the database), not
 * because of the job itself. Such a failure is worth retrying for much longer: it goes away on its
 * own, and giving up would leave a build failed or a merge check stale long after it has.
 */

/** A job that keeps failing on an outage gets at most this many attempts: over an hour of waits. */
export const OUTAGE_MAX_ATTEMPTS = 24

/** No host is waited for longer than this, whatever it asks (GitHub's rate limits reset hourly). */
export const MAX_RETRY_AFTER_MS = 65 * 60_000

const OUTAGE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'EHOSTDOWN',
  'ENETUNREACH',
  'ENETDOWN',
  // A disk or network volume that is full or gone for the moment.
  'EIO',
  'ENOSPC',
  'ESTALE',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
])

/** Postgres SQLSTATE classes: connection failures, out of resources, shutting down or starting up. */
const OUTAGE_SQLSTATE = /^(08\w{3}|53\w{3}|57P0[1-3])$/

const OUTAGE_NAMES = new Set(['TimeoutError', 'NetworkingError'])

const OUTAGE_MESSAGE = /connection terminated|timeout exceeded when trying to connect/i

const field = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined

/** An error and what caused it, outermost first (wrapped errors, and each error of an `AggregateError`). */
function causes(err: unknown, depth = 0): unknown[] {
  if (typeof err !== 'object' || err === null || depth > 5) return []
  const nested = err instanceof AggregateError ? err.errors : []
  return [
    err,
    ...[err instanceof Error ? err.cause : undefined, ...nested].flatMap((e) =>
      causes(e, depth + 1),
    ),
  ]
}

const isOutageStatus = (status: unknown) =>
  typeof status === 'number' && (status >= 500 || status === 429 || status === 408)

export function isOutage(err: unknown): boolean {
  return causes(err).some((e) => {
    const code = field(e, 'code')
    const name = field(e, 'name')
    const message = field(e, 'message')
    return (
      (typeof code === 'string' && (OUTAGE_CODES.has(code) || OUTAGE_SQLSTATE.test(code))) ||
      (typeof name === 'string' && OUTAGE_NAMES.has(name)) ||
      (typeof message === 'string' && OUTAGE_MESSAGE.test(message)) ||
      isOutageStatus(field(e, 'status')) ||
      isOutageStatus(field(field(e, '$metadata'), 'httpStatusCode')) ||
      typeof field(e, 'retryAfter') === 'number'
    )
  })
}

/** How long the other side asked to wait (an error's `retryAfter`, in seconds), capped; 0 when it didn't. */
export function askedWaitMs(err: unknown): number {
  const waits = causes(err).map((e) => field(e, 'retryAfter'))
  const seconds = waits.find((w) => typeof w === 'number' && Number.isFinite(w) && w > 0)
  return typeof seconds === 'number' ? Math.min(MAX_RETRY_AFTER_MS, seconds * 1000) : 0
}
