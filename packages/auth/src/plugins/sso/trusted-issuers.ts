import { webhookUrlProblem } from '@circi/core/node'
import type { Database } from '@circi/db'
import * as schema from '@circi/db/schema'
import { isNotNull } from 'drizzle-orm'

import { withIssuerCalls } from './issuer-calls.ts'

/**
 * better-auth only talks to origins it trusts. A workspace's identity provider is, by design, somewhere we don't know in advance, so an issuer is
 * trusted once it has passed the checks of the route that registers it: an owner or admin of the
 * workspace asked for it, and its address is one the server may call (`issuerProblem`).
 *
 * That trust covers the length of one registration (`withTrustedIssuer`) and, afterwards, the
 * requests of a workspace single sign-on, for the issuers that still pass (read per request, so
 * every server process agrees). No other request trusts them. Trusted or not, every call to an
 * issuer goes through `withIssuerCalls`, which looks at the address it really connects to.
 */

/** Why an issuer's address can't be used, or `undefined` when it's fine. */
export function issuerProblem(
  issuer: string,
  options: { allowPrivate?: boolean | undefined } = {},
): string | undefined {
  // The server fetches from this address, so it gets the same scrutiny as a webhook's: a public
  // https address, unless the operator allows private ones.
  const allowPrivate = options.allowPrivate === true
  const problem = webhookUrlProblem(issuer, { allowPrivate })
  if (problem) return problem
  if (!allowPrivate && new URL(issuer).protocol !== 'https:') return 'use an https address'
  return undefined
}

export const isWorkspaceSignIn = (request: Request | undefined): boolean => {
  if (!request) return false
  const { pathname } = new URL(request.url)
  return pathname === '/api/auth/sign-in/sso' || pathname.startsWith('/api/auth/sso/callback/')
}

export function trustedOriginsFor(
  db: Database,
  options: { allowPrivate?: boolean | undefined } = {},
): (request?: Request) => Promise<string[]> {
  return async (request) => {
    if (!isWorkspaceSignIn(request)) return []
    const rows = await db
      .select({ issuer: schema.ssoProvider.issuer })
      .from(schema.ssoProvider)
      .where(isNotNull(schema.ssoProvider.workspaceId))
    return [
      ...new Set(
        rows.flatMap(({ issuer }) =>
          issuerProblem(issuer, options) ? [] : [new URL(issuer).origin],
        ),
      ),
    ]
  }
}

/** Runs `run` with the issuer's origin trusted and its calls held to the rules, then withdraws that trust again. */
export async function withTrustedIssuer<T>(
  auth: { $context: Promise<{ trustedOrigins: string[] }> },
  issuer: string,
  run: () => Promise<T>,
  issuerFetch?: typeof fetch,
): Promise<T> {
  const context = await auth.$context
  const origin = new URL(issuer).origin
  context.trustedOrigins.push(origin)
  try {
    return await withIssuerCalls(issuerFetch, run)
  } finally {
    const at = context.trustedOrigins.lastIndexOf(origin)
    if (at >= 0) context.trustedOrigins.splice(at, 1)
  }
}
