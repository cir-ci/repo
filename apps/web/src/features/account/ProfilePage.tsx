import { Banner } from '@circi/ui'

import { Frame } from '#features/workspace-settings/Frame.tsx'
import { authClient } from '#lib/auth-client.ts'
import { useDocumentTitle } from '#lib/document-title.ts'

import { useWorkspaceOnlySession } from './api.ts'
import { LinkedAccounts } from './LinkedAccounts.tsx'
import { PasswordSection } from './PasswordSection.tsx'
import { SessionsSection } from './SessionsSection.tsx'
import { YouSection } from './YouSection.tsx'

/** Your account: name, the accounts you sign in with, your password, and where you're signed in. */
export function ProfilePage() {
  const { data: current } = authClient.useSession()
  const workspaceOnly = useWorkspaceOnlySession() === true
  useDocumentTitle('Profile')
  return (
    <Frame crumbs={['Account', 'Profile']} loading={!current}>
      {current ? (
        <>
          {workspaceOnly ? (
            <Banner title="You're signed in through a workspace's single sign-on.">
              To change your email or password, link accounts or see your other sessions, sign out
              and sign in another way.
            </Banner>
          ) : null}
          <YouSection
            key={current.user.id}
            user={current.user}
            {...(workspaceOnly ? { emailLocked: 'Sign in another way to change your email.' } : {})}
          />
          {workspaceOnly ? null : (
            <>
              <LinkedAccounts />
              <PasswordSection />
              <SessionsSection currentToken={current.session.token} />
            </>
          )}
        </>
      ) : null}
    </Frame>
  )
}
