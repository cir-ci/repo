import { describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { ProfilePage } from '#features/account/ProfilePage.tsx'
import { fakeFetch, json, pending } from '#test/support/fetch.ts'
import { renderPage } from '#test/support/render.tsx'
import { toastNamed } from '#test/support/toast.ts'

// This file drives the real better-auth client over the faked network, not the fake client `setup.ts` installs.
vi.unmock('#lib/auth-client.ts')

const now = Date.now()
const session = (id: string, agent: string, minutesAgo: number) => ({
  id,
  token: `token-${id}`,
  userAgent: agent,
  ipAddress: '10.0.0.1',
  createdAt: new Date(now - minutesAgo * 60_000).toISOString(),
})
const FIREFOX = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14) Gecko/20100101 Firefox/130.0'
const CHROME = 'Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36'

const signedIn = {
  'GET /api/auth/get-session': {
    session: {
      token: 'token-a',
      id: 'a',
      userId: 'u1',
      expiresAt: new Date(now + 1e9).toISOString(),
    },
    user: { id: 'u1', name: 'Ada Lovelace', email: 'ada@example.com' },
  },
  'GET /api/auth-methods': { password: true, email: false, sso: [] },
  'GET /api/capabilities': { mailConfigured: true },
  'GET /api/account/email-change': { pendingEmail: null },
  'GET /api/auth/list-accounts': [
    {
      id: 'a1',
      providerId: 'credential',
      accountId: 'u1',
      updatedAt: new Date(now - 3 * 86_400_000).toISOString(),
    },
  ],
}
const sessions = [session('b', CHROME, 120), session('a', FIREFOX, 5)]

describe('ProfilePage', () => {
  it('holds a skeleton while the sessions load, under the breadcrumb', async () => {
    fakeFetch({ ...signedIn, 'GET /api/auth/list-sessions': pending })
    await renderPage(<ProfilePage />)
    await expect.element(page.getByRole('navigation', { name: 'Breadcrumb' })).toBeVisible()
    await expect.element(page.getByRole('heading', { name: 'Sessions' })).toBeVisible()
    expect(document.querySelector('[data-slot="skeleton"]')).not.toBeNull()
    expect(page.getByRole('button', { name: 'Sign out', exact: true }).elements()).toHaveLength(0)
  })

  it('lists the devices, newest first, and offers no sign-out for this one', async () => {
    fakeFetch({ ...signedIn, 'GET /api/auth/list-sessions': sessions })
    await renderPage(<ProfilePage />)
    await expect.element(page.getByText('Firefox on macOS')).toBeVisible()
    await expect.element(page.getByText('This device')).toBeVisible()
    await expect.element(page.getByText('Chrome on Windows')).toBeVisible()
    await expect
      .element(page.getByRole('textbox', { name: 'Email' }))
      .toHaveValue('ada@example.com')
    const text = document.body.textContent ?? ''
    expect(text.indexOf('Firefox on macOS')).toBeLessThan(text.indexOf('Chrome on Windows'))
    expect(page.getByRole('button', { name: 'Sign out', exact: true }).elements()).toHaveLength(1)
  })

  it('says what went wrong and retries', async () => {
    let fail = true
    fakeFetch({
      ...signedIn,
      'GET /api/auth/list-sessions': () => (fail ? json({ message: 'down' }, 500) : sessions),
    })
    await renderPage(<ProfilePage />)
    await expect.element(page.getByText("This page couldn't be loaded")).toBeVisible()
    fail = false
    await page.getByRole('button', { name: 'Try again' }).click()
    await expect.element(page.getByText('Chrome on Windows')).toBeVisible()
  })

  it('signs another device out and refreshes the list', async () => {
    let list = sessions
    const calls = fakeFetch({
      ...signedIn,
      'GET /api/auth/list-sessions': () => list,
      'POST /api/auth/revoke-session': () => {
        list = list.filter((s) => s.id !== 'b')
        return { status: true }
      },
    })
    await renderPage(<ProfilePage />)
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await expect.element(page.getByText('Chrome on Windows')).not.toBeInTheDocument()
    expect(calls.find((c) => c.path === '/api/auth/revoke-session')?.body).toEqual({
      token: 'token-b',
    })
    // Only this device is left, so there is nothing to sign out of elsewhere.
    await expect
      .element(page.getByRole('button', { name: 'Sign out everywhere else' }))
      .not.toBeInTheDocument()
  })

  it('shows a failed sign-out as an alert', async () => {
    fakeFetch({
      ...signedIn,
      'GET /api/auth/list-sessions': sessions,
      'POST /api/auth/revoke-session': json({ message: 'no' }, 500),
    })
    await renderPage(<ProfilePage />)
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent("Couldn't sign that device out")
  })

  it('asks before signing out everywhere else, and only then does it', async () => {
    const calls = fakeFetch({
      ...signedIn,
      'GET /api/auth/list-sessions': sessions,
      'POST /api/auth/revoke-other-sessions': { status: true },
    })
    await renderPage(<ProfilePage />)
    await page.getByRole('button', { name: 'Sign out everywhere else' }).click()
    const dialog = page.getByRole('alertdialog', { name: 'Sign out everywhere else?' })
    await expect.element(dialog).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect.element(dialog).not.toBeInTheDocument()
    expect(calls.some((c) => c.path.endsWith('revoke-other-sessions'))).toBe(false)

    await page.getByRole('button', { name: 'Sign out everywhere else' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Sign out' }).click()
    await expect.element(dialog).not.toBeInTheDocument()
    expect(calls.filter((c) => c.path.endsWith('revoke-other-sessions'))).toHaveLength(1)
  })

  it('lists linked providers with a Remove, and offers the ones not linked yet', async () => {
    fakeFetch({
      ...signedIn,
      'GET /api/auth-methods': {
        password: true,
        email: false,
        sso: [
          { id: 'github', name: 'GitHub' },
          { id: 'google', name: 'Google' },
        ],
      },
      'GET /api/auth/list-accounts': [
        {
          id: 'a1',
          providerId: 'credential',
          accountId: 'u1',
          updatedAt: new Date().toISOString(),
        },
        { id: 'a2', providerId: 'github', accountId: '42', updatedAt: new Date().toISOString() },
      ],
      'GET /api/auth/list-sessions': sessions,
    })
    await renderPage(<ProfilePage />)
    await expect.element(page.getByRole('button', { name: 'Remove GitHub' })).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Link Google' })).toBeVisible()
    expect(page.getByRole('button', { name: 'Link GitHub' }).elements()).toHaveLength(0)
  })

  it('says so when the server offers nothing to link', async () => {
    fakeFetch({ ...signedIn, 'GET /api/auth/list-sessions': sessions })
    await renderPage(<ProfilePage />)
    await expect.element(page.getByText(/No other sign-in accounts are available/)).toBeVisible()
  })

  it("doesn't speak of a password to someone who signs in with email codes", async () => {
    fakeFetch({
      ...signedIn,
      'GET /api/auth/list-accounts': [],
      'GET /api/auth/list-sessions': sessions,
    })
    await renderPage(<ProfilePage />)
    await expect
      .element(page.getByText(/^You sign in with a code sent by email\. No other sign-in accounts/))
      .toBeVisible()
  })

  it("removes an account only after confirming, and shows the server's refusal", async () => {
    const calls = fakeFetch({
      ...signedIn,
      'GET /api/auth-methods': {
        password: true,
        email: false,
        sso: [{ id: 'github', name: 'GitHub' }],
      },
      'GET /api/auth/list-accounts': [
        { id: 'a2', providerId: 'github', accountId: '42', updatedAt: new Date().toISOString() },
      ],
      'GET /api/auth/list-sessions': sessions,
      'POST /api/auth/unlink-account': () =>
        json({ message: "You can't unlink your only account" }, 400),
    })
    await renderPage(<ProfilePage />)
    await page.getByRole('button', { name: 'Remove GitHub' }).click()
    await page.getByRole('button', { name: 'Cancel' }).click()
    expect(calls.some((c) => c.path.endsWith('unlink-account'))).toBe(false)
    await page.getByRole('button', { name: 'Remove GitHub' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
    await expect.element(page.getByText(/You can't unlink your only account/).first()).toBeVisible()
    // The account's own ID: the server doesn't know the provider's.
    expect(calls.find((c) => c.path.endsWith('unlink-account'))?.body).toEqual({ accountId: 'a2' })
  })

  it('says to sign in again when the sign-in is too old to remove an account', async () => {
    fakeFetch({
      ...signedIn,
      'GET /api/auth/list-accounts': [
        { id: 'a2', providerId: 'github', accountId: '42', updatedAt: new Date().toISOString() },
      ],
      'GET /api/auth/list-sessions': sessions,
      'POST /api/auth/unlink-account': () =>
        json({ code: 'SESSION_NOT_FRESH', message: 'Session is not fresh' }, 403),
    })
    await renderPage(<ProfilePage />)
    await page.getByRole('button', { name: 'Remove GitHub' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click()
    await expect
      .element(page.getByRole('alert').getByText(/Sign out and in again, then remove the account/))
      .toBeVisible()
  })

  it("explains a sign-in that covers one workspace, and offers nothing it can't do", async () => {
    fakeFetch({
      ...signedIn,
      'GET /api/auth/list-sessions': () =>
        json(
          { code: 'WORKSPACE_SESSION', message: 'To manage your account, sign in another way.' },
          403,
        ),
    })
    await renderPage(<ProfilePage />)
    await expect.element(page.getByText(/through a workspace's single sign-on/)).toBeVisible()
    await expect
      .element(page.getByRole('textbox', { name: 'Email' }))
      .toHaveAttribute('readonly', '')
    await expect.element(page.getByRole('textbox', { name: 'Display name' })).toBeEnabled()
    for (const name of ['Signed in with', 'Password', 'Sessions']) {
      expect(page.getByRole('heading', { name }).elements()).toHaveLength(0)
    }
    expect(page.getByRole('button', { name: 'Change password' }).elements()).toHaveLength(0)
  })

  it('saves a changed display name with its ✓, with a Name saved toast', async () => {
    const calls = fakeFetch({
      ...signedIn,
      'GET /api/auth/list-sessions': sessions,
      'POST /api/auth/update-user': { status: true },
    })
    await renderPage(<ProfilePage />)
    // Nothing differs yet, so there is no ✓ and no Save button.
    expect(page.getByRole('button', { name: 'Save Display name' }).elements()).toHaveLength(0)
    expect(page.getByRole('button', { name: 'Save changes' }).elements()).toHaveLength(0)
    await page.getByRole('textbox', { name: 'Display name' }).fill('  Ada King ')
    expect(calls.some((c) => c.path.endsWith('update-user'))).toBe(false)
    await page.getByRole('button', { name: 'Save Display name' }).click()
    await expect
      .poll(() => calls.find((c) => c.path.endsWith('update-user'))?.body)
      .toEqual({ name: 'Ada King' })
    await expect.element(toastNamed('Name saved')).toBeInTheDocument()
  })

  it('saves the display name on Enter', async () => {
    const calls = fakeFetch({
      ...signedIn,
      'GET /api/auth/list-sessions': sessions,
      'POST /api/auth/update-user': { status: true },
    })
    await renderPage(<ProfilePage />)
    await page.getByRole('textbox', { name: 'Display name' }).fill('Ada King')
    await userEvent.keyboard('{Enter}')
    await expect
      .poll(() => calls.find((c) => c.path.endsWith('update-user'))?.body)
      .toEqual({ name: 'Ada King' })
  })

  it('does nothing when the display name field is left; Escape puts the saved name back', async () => {
    const calls = fakeFetch({ ...signedIn, 'GET /api/auth/list-sessions': sessions })
    await renderPage(<ProfilePage />)
    const field = page.getByRole('textbox', { name: 'Display name' })
    await field.fill('Ada King')
    await page.getByRole('textbox', { name: 'Email' }).click()
    expect(calls.some((c) => c.path.endsWith('update-user'))).toBe(false)
    await expect.element(field).toHaveValue('Ada King')
    await expect.element(page.getByRole('button', { name: 'Save Display name' })).toBeVisible()
    await field.click()
    await userEvent.keyboard('{Escape}')
    await expect.element(field).toHaveValue('Ada Lovelace')
    await expect
      .element(page.getByRole('button', { name: 'Save Display name' }))
      .not.toBeInTheDocument()
    expect(calls.some((c) => c.path.endsWith('update-user'))).toBe(false)
  })

  it('shows the ✓ only while the display name differs from the saved one', async () => {
    fakeFetch({ ...signedIn, 'GET /api/auth/list-sessions': sessions })
    await renderPage(<ProfilePage />)
    const field = page.getByRole('textbox', { name: 'Display name' })
    await expect.element(field).toHaveValue('Ada Lovelace')
    const check = page.getByRole('button', { name: 'Save Display name' })
    expect(check.elements()).toHaveLength(0)
    await field.fill('Ada')
    await expect.element(check).toBeVisible()
    await field.fill('Ada Lovelace')
    await expect.element(check).not.toBeInTheDocument()
  })

  it('has one Display Settings section: the picture, the display name and the read-only email in one row', async () => {
    await page.viewport(1000, 900)
    // Without mail the address can't be confirmed, so it is shown read-only (with mail it is editable).
    fakeFetch({
      ...signedIn,
      'GET /api/capabilities': { mailConfigured: false },
      'GET /api/auth/list-sessions': sessions,
    })
    await renderPage(<ProfilePage />)
    const section = page.getByRole('region', { name: 'Details' })
    await expect.element(section).toBeVisible()
    await expect.element(section.getByRole('button', { name: 'Change picture' })).toBeVisible()
    const field = section.getByRole('textbox', { name: 'Display name' })
    const email = section.getByRole('textbox', { name: 'Email' })
    await expect.element(field).toHaveValue('Ada Lovelace')
    await expect.element(email).toHaveValue('ada@example.com')
    await expect.element(email).toHaveAttribute('readonly')
    expect(page.getByRole('region', { name: 'Name and picture' }).elements()).toHaveLength(0)

    const picture = section
      .getByRole('button', { name: 'Change picture' })
      .element()
      .getBoundingClientRect()
    const nameBox = field.element().getBoundingClientRect()
    const emailBox = email.element().getBoundingClientRect()
    expect(picture.right).toBeLessThanOrEqual(nameBox.left)
    expect(nameBox.right).toBeLessThanOrEqual(emailBox.left)
    expect(Math.abs(nameBox.top - emailBox.top)).toBeLessThan(2)
  })

  it('opens where the picture comes from from the avatar', async () => {
    fakeFetch({ ...signedIn, 'GET /api/auth/list-sessions': sessions })
    await renderPage(<ProfilePage />)
    const button = page.getByRole('button', { name: 'Change picture' })
    await button.click()
    await expect
      .element(
        page
          .getByRole('dialog', { name: 'Picture' })
          .getByText(/picture of the account you sign in with/),
      )
      .toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(button).toHaveFocus()
  })

  it('shows why the display name could not be saved, in line', async () => {
    fakeFetch({
      ...signedIn,
      'GET /api/auth/list-sessions': sessions,
      'POST /api/auth/update-user': json({ message: 'Name is too long' }, 400),
    })
    await renderPage(<ProfilePage />)
    await page.getByRole('textbox', { name: 'Display name' }).fill('Ada King')
    await page.getByRole('button', { name: 'Save Display name' }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('Name is too long')
    // What was typed stays, with its ✓, to try again.
    await expect
      .element(page.getByRole('textbox', { name: 'Display name' }))
      .toHaveValue('Ada King')
    await expect.element(page.getByRole('button', { name: 'Save Display name' })).toBeVisible()
  })

  it('does not send an empty display name', async () => {
    const calls = fakeFetch({ ...signedIn, 'GET /api/auth/list-sessions': sessions })
    await renderPage(<ProfilePage />)
    await page.getByRole('textbox', { name: 'Display name' }).fill('   ')
    await page.getByRole('button', { name: 'Save Display name' }).click()
    await expect.element(page.getByText('Enter your name')).toBeVisible()
    expect(calls.some((c) => c.path.endsWith('update-user'))).toBe(false)
  })

  it('changes the password from a dialog after checking it locally', async () => {
    const calls = fakeFetch({
      ...signedIn,
      'GET /api/auth/list-sessions': sessions,
      'POST /api/auth/change-password': { status: true },
    })
    await renderPage(<ProfilePage />)
    await page.getByRole('button', { name: 'Change password' }).click()
    const dialog = page.getByRole('dialog', { name: 'Change password' })
    await dialog.getByLabelText('Current password').fill('old-password-123')
    await dialog.getByLabelText('New password', { exact: true }).fill('short')
    await dialog.getByLabelText('Confirm new password').fill('different')
    await dialog.getByRole('button', { name: 'Change password' }).click()
    await expect.element(dialog.getByText('Use at least 12 characters')).toBeVisible()
    await expect.element(dialog.getByText("The two passwords don't match")).toBeVisible()
    expect(calls.some((c) => c.path.endsWith('change-password'))).toBe(false)

    await dialog.getByLabelText('New password', { exact: true }).fill('a-much-longer-password')
    await dialog.getByLabelText('Confirm new password').fill('a-much-longer-password')
    await dialog.getByRole('button', { name: 'Change password' }).click()
    await expect.element(dialog).not.toBeInTheDocument()
    expect(calls.find((c) => c.path.endsWith('change-password'))?.body).toEqual({
      currentPassword: 'old-password-123',
      newPassword: 'a-much-longer-password',
      revokeOtherSessions: false,
    })
  })

  it("shows the server's reason when the password is wrong", async () => {
    fakeFetch({
      ...signedIn,
      'GET /api/auth/list-sessions': sessions,
      'POST /api/auth/change-password': json({ message: 'Invalid password' }, 400),
    })
    await renderPage(<ProfilePage />)
    await page.getByRole('button', { name: 'Change password' }).click()
    const dialog = page.getByRole('dialog', { name: 'Change password' })
    await dialog.getByLabelText('Current password').fill('nope-nope-nope')
    await dialog.getByLabelText('New password', { exact: true }).fill('a-much-longer-password')
    await dialog.getByLabelText('Confirm new password').fill('a-much-longer-password')
    await dialog.getByRole('button', { name: 'Change password' }).click()
    await expect.element(dialog.getByRole('alert')).toHaveTextContent('Invalid password')
  })

  it('has no password section for an account without a password', async () => {
    fakeFetch({
      ...signedIn,
      'GET /api/auth/list-accounts': [],
      'GET /api/auth/list-sessions': sessions,
    })
    await renderPage(<ProfilePage />)
    await expect.element(page.getByText('Chrome on Windows')).toBeVisible()
    expect(page.getByRole('button', { name: 'Change password' }).elements()).toHaveLength(0)
  })
})

const email = () => page.getByRole('textbox', { name: 'Email' })

describe('ProfilePage email', () => {
  const withSessions = { ...signedIn, 'GET /api/auth/list-sessions': sessions }

  it('saves with the check, toasts where to confirm, and shows the pending line', async () => {
    let pendingEmail: string | null = null
    const calls = fakeFetch({
      ...withSessions,
      'GET /api/account/email-change': () => ({ pendingEmail }),
      'POST /api/auth/change-email': () => {
        pendingEmail = 'ada@new.test'
        return { status: true }
      },
    })
    await renderPage(<ProfilePage />)
    await expect.element(email()).toHaveValue('ada@example.com')
    expect(page.getByRole('button', { name: 'Save Email' }).elements()).toHaveLength(0)
    await email().fill('ada@new.test')
    await page.getByRole('button', { name: 'Save Email' }).click()
    await expect.element(toastNamed('Check ada@new.test to confirm the change')).toBeVisible()
    await expect.element(page.getByText('Waiting for confirmation of ada@new.test')).toBeVisible()
    // The field goes back to the current address, so the ✓ doesn't stay to send the mail again.
    await expect.element(email()).toHaveValue('ada@example.com')
    expect(page.getByRole('button', { name: 'Save Email' }).elements()).toHaveLength(0)
    const request = calls.find((c) => c.path === '/api/auth/change-email')
    expect(request?.body).toEqual({ newEmail: 'ada@new.test', callbackURL: '/account/profile' })
  })

  it('saves with Enter and puts the saved address back with Escape', async () => {
    const calls = fakeFetch({ ...withSessions, 'POST /api/auth/change-email': { status: true } })
    await renderPage(<ProfilePage />)
    await expect.element(email()).toHaveValue('ada@example.com')
    await email().fill('typo@new.test')
    await userEvent.keyboard('{Escape}')
    await expect.element(email()).toHaveValue('ada@example.com')
    await email().fill('ada@new.test')
    await userEvent.keyboard('{Enter}')
    await expect.element(toastNamed('Check ada@new.test to confirm the change')).toBeVisible()
    expect(calls.filter((c) => c.path === '/api/auth/change-email')).toHaveLength(1)
  })

  it('refuses an invalid address on the field without asking the server', async () => {
    const calls = fakeFetch(withSessions)
    await renderPage(<ProfilePage />)
    await expect.element(email()).toHaveValue('ada@example.com')
    await email().fill('nope')
    await userEvent.keyboard('{Enter}')
    await expect.element(page.getByText('Enter a valid email address')).toBeVisible()
    expect(calls.some((c) => c.path === '/api/auth/change-email')).toBe(false)
  })

  it('shows an address that is already in use as a field error', async () => {
    fakeFetch({
      ...withSessions,
      'POST /api/auth/change-email': () =>
        json({ message: 'That email address is already in use' }, 400),
    })
    await renderPage(<ProfilePage />)
    await expect.element(email()).toHaveValue('ada@example.com')
    await email().fill('taken@example.com')
    await userEvent.keyboard('{Enter}')
    await expect.element(email()).toHaveAccessibleDescription(/already in use/)
    expect(toastNamed('Check taken@example.com to confirm the change').elements()).toHaveLength(0)
  })

  it('keeps the field read-only and says who can change it when the instance has no mail', async () => {
    fakeFetch({ ...withSessions, 'GET /api/capabilities': { mailConfigured: false } })
    await renderPage(<ProfilePage />)
    await expect
      .element(page.getByText('Only an instance admin can change your email.'))
      .toBeVisible()
    await expect.element(email()).toHaveAttribute('readonly')
  })
})
