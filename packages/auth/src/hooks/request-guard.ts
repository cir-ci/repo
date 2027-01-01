import {
  getSessionMethod,
  hasLostWorkspace,
  isInstanceAdmin,
  isWorkspaceScoped,
  providerRefusal,
  workspaceAcceptsSession,
} from '@circi/db/queries'
import { takeEmailCodeSlot } from '@circi/db/repositories'
import * as schema from '@circi/db/schema'
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { eq, or } from 'drizzle-orm'

import { outsideIssuerCalls } from '#plugins/sso/issuer-calls.ts'
import type { AuthOptions } from '#src/options.ts'

import { guardEmailChange } from './email-change.ts'
import { rememberOpenInvitations } from './invitations.ts'
import { guardOwnerRemoval } from './member-removal.ts'

async function passwordLoginOn(setting: AuthOptions['passwordLogin']): Promise<boolean> {
  if (typeof setting === 'function') return setting()
  return setting !== false
}

/**
 * Every better-auth path that makes a code (and so may send mail), whichever plugin option or
 * deprecated alias reaches it. Each is limited per address.
 */
const CODE_REQUEST_PATHS: ReadonlySet<string> = new Set([
  '/email-otp/send-verification-otp',
  '/email-otp/request-password-reset',
  '/forget-password/email-otp',
  '/email-otp/request-email-change',
])

/** Where a sign-in through a provider, or linking one, starts. */
const PROVIDER_START_PATHS: ReadonlySet<string> = new Set(['/sign-in/social', '/link-social'])

/** Whether a single sign-on names its workspace, and no provider, email address or domain. */
function namesOnlyWorkspace(body: unknown): boolean {
  if (typeof body !== 'object' || body === null) return false
  return (
    typeof Reflect.get(body, 'organizationSlug') === 'string' &&
    ['providerId', 'email', 'domain'].every((key) => Reflect.get(body, key) === undefined)
  )
}

/** The address a code request names: `email`, or `newEmail` for an email change. */
function codeAddress(body: unknown): string {
  if (typeof body !== 'object' || body === null) return ''
  const email: unknown = Reflect.get(body, 'email')
  const newEmail: unknown = Reflect.get(body, 'newEmail')
  if (typeof email === 'string') return email
  return typeof newEmail === 'string' ? newEmail : ''
}

type Reference = { id: string } | { slug: string }

/**
 * Every workspace a request names, by ID or slug.
 */
function workspaceRefs(source: unknown): Reference[] {
  if (typeof source !== 'object' || source === null) return []
  const read = (key: string): string | undefined => {
    const value: unknown = Reflect.get(source, key)
    if (value === undefined || value === null || value === '') return undefined
    if (typeof value === 'string') return value
    throw new APIError('BAD_REQUEST', { message: `${key} must be given once, as text` })
  }
  const id = read('organizationId')
  const slug = read('organizationSlug')
  return [...(id ? [{ id }] : []), ...(slug ? [{ slug }] : [])]
}

/** The invitation a request accepts or cancels. */
function invitationRef(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const id: unknown = Reflect.get(body, 'invitationId')
  return typeof id === 'string' ? id : undefined
}

/** What someone does with their account as a whole, or with other people's. */
const ACCOUNT_PATHS: ReadonlySet<string> = new Set([
  '/change-email',
  '/change-password',
  '/verify-password',
  '/delete-user',
  '/link-social',
  '/unlink-account',
  '/account-info',
  '/get-access-token',
  '/refresh-token',
  '/list-sessions',
  '/update-session',
  '/revoke-session',
  '/revoke-sessions',
  '/revoke-other-sessions',
])
const ACCOUNT_PREFIXES = ['/admin/', '/api-key/']

/** Signing in, or finishing it, and signing out work whatever session the browser still has. */
const WITHOUT_SESSION = ['/sign-in/', '/sign-out', '/email-otp/', '/callback/', '/sso/callback/']

/** A session through a provider that has no workspace opens nothing: it counts as signed out. */
async function guardLostWorkspace(
  options: Pick<AuthOptions, 'db'>,
  ctx: Parameters<typeof getSessionFromCtx>[0] & { path?: string; request?: Request | undefined },
): Promise<void> {
  const { path, request } = ctx
  // Without a request it's the server's own call: its session hook looks at the same thing.
  if (!request || !path || WITHOUT_SESSION.some((p) => path.startsWith(p))) return
  const session = await getSessionFromCtx(ctx)
  if (session && (await hasLostWorkspace(options.db, session.session.id))) {
    throw new APIError('UNAUTHORIZED', { message: 'Sign in again.' })
  }
}

/**
 * A session through a workspace's own identity provider opens that workspace and nothing else,
 * so it doesn't manage the account: that takes a sign-in of the person's own.
 */
async function guardAccount(
  options: Pick<AuthOptions, 'db'>,
  ctx: Parameters<typeof getSessionFromCtx>[0] & { path?: string },
): Promise<void> {
  // Endpoints that exist only for the server have no path.
  const { path } = ctx
  if (!path) return
  if (!ACCOUNT_PATHS.has(path) && !ACCOUNT_PREFIXES.some((p) => path.startsWith(p))) return
  const session = await getSessionFromCtx(ctx)
  if (!session) return
  if (isWorkspaceScoped(await getSessionMethod(options.db, session.session.id))) {
    throw new APIError('FORBIDDEN', {
      message:
        "You're signed in through a workspace's single sign-on. To manage your account, sign in another way.",
      code: 'WORKSPACE_SESSION',
    })
  }
}

/**
 * Runs before better-auth handles a request:
 *
 * - a provider sign-in (or linking one) goes through the provider's page and back to its callback,
 *   where CirCI's account rules apply; that page is the only way in;
 * - changing the email address needs mail and a free address, and its confirmation link a signed-in
 *   browser (see `guardEmailChange`);
 * - sign-in code requests are limited per address, on top of better-auth's per-IP limit;
 * - better-auth's own organization endpoints (CirCI's workspaces: members, invitations) obey a workspace's
 *   login-method rules like the rest of the dashboard: a refused session gets "not found", and
 *   one that signed in with a GitHub or Google the workspace switched off gets 403 with the
 *   reason (instance admins are never refused that way). Every workspace a request concerns
 *   counts: named by ID, by slug, through an invitation, or as the session's active one. So
 *   nobody joins a workspace through a method it does not allow;
 * - a session through a workspace's own identity provider doesn't manage the account.
 */
export function requestGuard(
  options: Pick<AuthOptions, 'db' | 'mailer' | 'passwordLogin' | 'refresh'>,
) {
  return createAuthMiddleware(async (ctx) => {
    // The instance's own providers are the operator's addresses, not a workspace's.
    await outsideIssuerCalls(async () => options.refresh?.())
    if (ctx.path === '/sign-in/email' && !(await passwordLoginOn(options.passwordLogin))) {
      throw new APIError('FORBIDDEN', {
        message: 'Password sign-in is turned off on this instance.',
        code: 'PASSWORD_LOGIN_OFF',
      })
    }
    if (PROVIDER_START_PATHS.has(ctx.path) && ctx.body?.idToken !== undefined) {
      throw new APIError('BAD_REQUEST', {
        message: "Sign in through the provider's own page.",
        code: 'ID_TOKEN_NOT_SUPPORTED',
      })
    }
    // A workspace's sign-in starts from the workspace, never from a provider or an address.
    if (ctx.path === '/sign-in/sso' && !namesOnlyWorkspace(ctx.body)) {
      throw new APIError('BAD_REQUEST', { message: 'Say which workspace to sign in to.' })
    }
    await guardLostWorkspace(options, ctx)
    await guardAccount(options, ctx)
    await rememberOpenInvitations(options, ctx)
    await guardOwnerRemoval(options, ctx, async () => (await getSessionFromCtx(ctx))?.user.id)
    await guardEmailChange(options, ctx)
    if (ctx.path === '/change-password') {
      const { currentPassword, newPassword } = ctx.body ?? {}
      if (typeof currentPassword === 'string' && currentPassword === newPassword) {
        throw new APIError('BAD_REQUEST', {
          message: 'The new password must be different from the current one.',
          code: 'PASSWORD_UNCHANGED',
        })
      }
      return
    }
    if (CODE_REQUEST_PATHS.has(ctx.path)) {
      // Counted for every address, so refusing never reveals which ones have accounts.
      const email = codeAddress(ctx.body)
      if (email && !(await takeEmailCodeSlot(options.db, email))) {
        throw new APIError('TOO_MANY_REQUESTS', {
          message: 'Too many sign-in codes requested for this address. Try again later.',
        })
      }
      return
    }
    // Reading an invitation is for the address it was sent to, whichever way they signed in.
    if (!ctx.path.startsWith('/organization/') || ctx.path === '/organization/get-invitation')
      return
    const refs = [...workspaceRefs(ctx.body), ...workspaceRefs(ctx.query)]
    const invitationId = invitationRef(ctx.body)
    if (invitationId) {
      const [invitation] = await options.db
        .select({ workspaceId: schema.invitation.workspaceId })
        .from(schema.invitation)
        .where(eq(schema.invitation.id, invitationId))
      if (invitation) refs.push({ id: invitation.workspaceId })
    }
    const session = await getSessionFromCtx(ctx)
    if (!session) return
    if (!refs.some((ref) => 'id' in ref)) {
      // Without an ID, the endpoint may use the workspace the session has active.
      const active: unknown = Reflect.get(session.session, 'activeOrganizationId')
      if (typeof active === 'string' && active) refs.push({ id: active })
    }
    if (refs.length === 0) return
    const workspaces = await options.db
      .select({ id: schema.workspace.id })
      .from(schema.workspace)
      .where(
        or(
          ...refs.map((ref) =>
            'id' in ref ? eq(schema.workspace.id, ref.id) : eq(schema.workspace.slug, ref.slug),
          ),
        ),
      )
    if (workspaces.length === 0) return
    const method = (await getSessionMethod(options.db, session.session.id)) ?? 'unknown'
    const instanceAdmin = await isInstanceAdmin(options.db, session.user.id)
    for (const workspace of workspaces) {
      if (!instanceAdmin) {
        // oxlint-disable-next-line no-await-in-loop -- two or three workspaces at most
        const refusal = await providerRefusal(options.db, { workspaceId: workspace.id, method })
        if (refusal) throw new APIError('FORBIDDEN', { message: refusal })
      }
      // oxlint-disable-next-line no-await-in-loop
      if (!(await workspaceAcceptsSession(options.db, workspace.id, method))) {
        throw new APIError('NOT_FOUND', { message: 'Workspace not found' })
      }
    }
  })
}
