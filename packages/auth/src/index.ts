export { type Auth, createAuth } from './auth.ts'
export {
  CI_KEY_CONFIG,
  CI_KEY_PREFIX,
  EMAIL_CODE_TTL_SECONDS,
  INVITATION_TTL_SECONDS,
  MIN_PASSWORD_LENGTH,
  SESSION_COOKIE_CACHE_SECONDS,
} from './constants.ts'
export { hasPendingInvitation } from './operations/accounts.ts'
export {
  findSsoProviderWorkspaceId,
  listWorkspaceSsoProviders,
} from './operations/workspace-sso.ts'
export type { AuthOptions } from './options.ts'
export { authPlugins } from './plugins/index.ts'

export {
  createLiveMailer,
  createSmtpMailer,
  MailNotConfiguredError,
  type Mailer,
  signInMail,
  invitationMail,
} from './mail.ts'

export {
  addMember,
  addMemberById,
  createWorkspace,
  createProjectWithToken,
  createUser,
  deleteNewUser,
  deleteProjectWithToken,
  generatePassword,
  type IssuedToken,
  rotateProjectToken,
  sendSignInCode,
  setInstanceAdmin,
  setUserEmail,
  setUserPassword,
  updateWorkspace,
  verifyProjectToken,
} from './operations/admin.ts'

export { isAPIError as isAuthApiError } from 'better-auth/api'
export { fromNodeHeaders } from 'better-auth/node'
export { isSetupCode, setupCode } from './operations/setup.ts'
export { issuerProblem, withTrustedIssuer } from './plugins/sso/trusted-issuers.ts'
export { callbackUrl, type SsoProvider } from './plugins/sso/sso.ts'
