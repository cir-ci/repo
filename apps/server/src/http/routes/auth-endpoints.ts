/**
 * The better-auth endpoints CirCI serves under `/api/auth`: those the dashboard calls and the ones
 * a sign-in passes through. better-auth and its plugins have many more; everything that isn't
 * listed is not found, because CirCI has a route of its own with its own rules for it, or no use
 * for it. The server itself calls `auth.api` directly, which needs no entry here.
 *
 * A new `authClient` call in the dashboard needs its endpoint added.
 */
const ENDPOINTS: ReadonlySet<string> = new Set([
  // Signing in and out.
  'POST /sign-in/email',
  'POST /sign-in/social',
  'POST /sign-in/sso',
  'POST /sign-out',
  'GET /get-session',
  // Where better-auth sends a browser whose sign-in failed before it knew the page to return to.
  'GET /error',
  // The person's own account.
  'POST /update-user',
  'POST /change-password',
  'POST /change-email',
  'GET /verify-email',
  'GET /list-accounts',
  'POST /link-social',
  'POST /unlink-account',
  'GET /list-sessions',
  'POST /revoke-session',
  'POST /revoke-other-sessions',
  // Members and invitations.
  'GET /organization/get-full-organization',
  'GET /organization/get-invitation',
  'POST /organization/invite-member',
  'POST /organization/cancel-invitation',
  'POST /organization/accept-invitation',
  'POST /organization/update-member-role',
  'POST /organization/remove-member',
])

/** Served only while email codes are offered. */
const EMAIL_CODE_ENDPOINTS: ReadonlySet<string> = new Set([
  'POST /email-otp/send-verification-otp',
  'POST /sign-in/email-otp',
])

/** Where identity providers send the browser back: the instance's, and a workspace's own. */
const CALLBACK = /^GET \/(?:sso\/)?callback\/[A-Za-z0-9_-]+$/

/** Whether CirCI serves this better-auth endpoint (`path` is below `/api/auth`), and when. */
export function authEndpoint(method: string, path: string): 'always' | 'email-codes' | 'never' {
  const endpoint = `${method} ${path}`
  if (ENDPOINTS.has(endpoint) || CALLBACK.test(endpoint)) return 'always'
  return EMAIL_CODE_ENDPOINTS.has(endpoint) ? 'email-codes' : 'never'
}
