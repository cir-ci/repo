import { absorbFileSignatures } from './file-signatures.ts'
import { isApprovalRequest } from './prompt-rules.ts'
import { usePwaStore } from './stores/pwa-store.ts'

/** The dashboard API's fetch wrapper: JSON in and out, errors as `HttpError`. */

export class HttpError extends Error {
  readonly status: number
  /** Messages keyed by the field they are about, when the server says (`{ error, fields }`). */
  readonly fields: Readonly<Record<string, string>>
  constructor(status: number, message: string, fields: Record<string, string> = {}) {
    super(message)
    this.name = 'HttpError'
    this.status = status
    this.fields = fields
  }
}

/** The connection is why it failed: the request got no answer, and the browser says it is offline. */
export const isOffline = (error: unknown): boolean =>
  !(error instanceof HttpError) && 'onLine' in navigator && !navigator.onLine
export const OFFLINE = "You're offline"

/** `{ field: 'message' }` from a reply's `fields`; anything else is ignored. */
export function fieldMessages(value: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (typeof value !== 'object' || value === null) return out
  for (const [key, message] of Object.entries(value)) {
    if (typeof message === 'string') out[key] = message
  }
  return out
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      accept: 'application/json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  })
  if (!res.ok) {
    let message = `HTTP ${res.status}`
    let fields: Record<string, string> = {}
    try {
      const body: unknown = await res.json()
      if (
        typeof body === 'object' &&
        body !== null &&
        'error' in body &&
        typeof body.error === 'string'
      ) {
        message = body.error
      }
      if (typeof body === 'object' && body !== null && 'fields' in body)
        fields = fieldMessages(body.fields)
    } catch {
      // Non-JSON error body: keep the status line.
    }
    throw new HttpError(res.status, message, fields)
  }
  // The first approval makes the install and notification offers appropriate.
  if (isApprovalRequest((init.method ?? 'GET').toUpperCase(), path, init.body)) {
    usePwaStore.getState().recordApproval()
  }
  // No-content answers (deletes) carry nothing to parse; callers of those ask for `undefined`.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  if (res.status === 204) return undefined as T
  // The shapes come from `@circi/api`, which the server checks its read models against.
  const body: unknown = await res.json()
  absorbFileSignatures(body)
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return body as T
}

export const getJson = <T>(path: string) => request<T>(path)

export const post = <T>(path: string, body: unknown) =>
  request<T>(path, { method: 'POST', body: JSON.stringify(body) })

export const send = <T>(method: 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown) =>
  request<T>(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })

/** A path segment, escaped. */
export const seg = encodeURIComponent
