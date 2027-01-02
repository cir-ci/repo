import { beforeEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { ProjectDialogs } from '#features/projects/ProjectDialogs.tsx'
import { ProjectsPage } from '#features/projects/ProjectsPage.tsx'
import { useOverlayStore } from '#lib/stores/overlay-store.ts'
import { ADA, mockAuthClient } from '#test/support/auth-client.ts'
import { stubClipboard } from '#test/support/clipboard.ts'
import { fakeApi } from '#test/support/fetch.ts'
import { renderPage } from '#test/support/render.tsx'
import { openDialogs } from '#test/support/toast.ts'

const caps = {
  canCreateWorkspace: false,
  instanceAdmin: false,
  manageableWorkspaces: [
    { slug: 'acme', name: 'Acme' },
    { slug: 'globex', name: 'Globex' },
  ],
  refusingWorkspaces: [],
}

const integration = {
  id: 'i1',
  kind: 'github',
  group: 'git',
  kindName: 'GitHub',
  name: 'Installation 5',
  needsAttention: false,
  attentionReason: null,
  projectCount: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
}

const routes = () => ({
  'GET /api/projects': { body: { projects: [] } },
  'GET /api/capabilities': { body: caps },
  'GET /api/workspaces/acme/integrations': {
    body: { canManage: true, integrations: [integration], catalog: [] },
  },
  'GET /api/workspaces/globex/integrations': {
    body: { canManage: true, integrations: [], catalog: [] },
  },
  'GET /api/workspaces/acme/integrations/i1/targets': {
    body: { targets: [{ id: 'r1', name: 'acme/web' }] },
  },
  'POST /api/workspaces/acme/projects': {
    body: {
      project: { slug: 'checkout-flows', name: 'Checkout flows', color: 'slate', icon: null },
      token: 'circi_secret_token_value',
    },
  },
})

const workspaceMember = (id: string, name: string) => ({
  id: `m-${id}`,
  userId: id,
  role: id === ADA.id ? 'owner' : 'member',
  user: { id, name, email: `${name.split(' ')[0]?.toLowerCase()}@acme.test`, image: null },
})

const auth = mockAuthClient().organization

beforeEach(() => {
  auth.getFullOrganization.mockResolvedValue({
    data: {
      id: 'ws1',
      name: 'Acme',
      slug: 'acme',
      members: [
        workspaceMember(ADA.id, ADA.name),
        workspaceMember('u2', 'Grace Hopper'),
        workspaceMember('u3', 'Alan Turing'),
      ],
      invitations: [],
    },
    error: null,
  })
})

const show = () =>
  renderPage(
    <>
      <ProjectsPage />
      <ProjectDialogs />
    </>,
    { route: '/', url: '/', announcer: true },
  )

async function open() {
  const api = fakeApi(routes())
  const screen = await show()
  await page.getByRole('button', { name: 'New project' }).first().click()
  await expect.element(page.getByRole('dialog', { name: 'New project' })).toBeVisible()
  return { api, ...screen }
}

describe('New project dialog', () => {
  it('opens from the Projects page and from the empty state, and asks for a name first', async () => {
    const { api } = await open()
    await expect.element(page.getByText('Step 1 of 2')).toBeVisible()
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect.element(page.getByText('Enter a name')).toBeVisible()
    expect(api.of('POST')).toHaveLength(0)
  })

  it('opens from anywhere through the overlay store', async () => {
    fakeApi(routes())
    await show()
    useOverlayStore.getState().setNewProjectOpen(true)
    await expect.element(page.getByRole('dialog', { name: 'New project' })).toBeVisible()
  })

  it('shows the address from the name and the default branch', async () => {
    await open()
    await page.getByRole('textbox', { name: 'Name' }).fill('Checkout flows')
    await expect.element(page.getByText('/acme/checkout-flows')).toBeVisible()
    await expect.element(page.getByRole('textbox', { name: 'Default branch' })).toHaveValue('main')
  })

  it('puts you in the project, fixed, and posts the people picked besides you', async () => {
    const { api } = await open()
    await page.getByRole('textbox', { name: 'Name' }).fill('Checkout flows')
    const field = page.getByRole('group', { name: /Members/ })
    await expect.element(field).toMatchTextContent(/Ada Lovelace\s*· you/)
    // You can't be removed here: there is no Remove for your own chip.
    expect(field.getByRole('button', { name: /^Remove / }).elements()).toHaveLength(0)

    const add = field.getByRole('button', { name: 'Add members' })
    await expect.element(add).toHaveAttribute('aria-expanded', 'false')
    expect(page.getByRole('list', { name: 'Workspace members' }).elements()).toHaveLength(0)
    await add.click()
    await expect.element(add).toHaveAttribute('aria-expanded', 'true')
    const choices = page.getByRole('list', { name: 'Workspace members' })
    // Never yourself among the choices.
    expect(choices.getByRole('checkbox', { name: /Ada Lovelace/ }).elements()).toHaveLength(0)
    await choices.getByRole('checkbox', { name: /Grace Hopper/ }).click()
    await expect.element(field.getByRole('button', { name: 'Remove Grace Hopper' })).toBeVisible()

    await page.getByRole('button', { name: 'Create project' }).click()
    await expect.element(page.getByRole('dialog', { name: 'Project created' })).toBeVisible()
    expect(api.of('POST')[0]).toMatchObject({
      body: { name: 'Checkout flows', memberIds: ['u2'] },
    })
  })

  it('creates the project, then shows the token once with a tab per CI system', async () => {
    const { api, router } = await open()
    await page.getByRole('textbox', { name: 'Name' }).fill('Checkout flows')
    await page.getByRole('button', { name: 'Create project' }).click()
    const dialog = page.getByRole('dialog', { name: 'Project created' })
    await expect.element(dialog).toBeVisible()
    expect(api.of('POST')[0]).toMatchObject({ body: { name: 'Checkout flows' } })
    // Nothing else is sent when the branch is main and no repository was picked.
    expect(api.of('PATCH')).toHaveLength(0)
    expect(api.of('PUT')).toHaveLength(0)

    // The token, once.
    await expect.element(dialog.getByText('circi_secret_token_value')).toBeVisible()
    await expect.element(dialog.getByText(/only time the token is shown/)).toBeVisible()
    await expect.element(dialog.getByRole('button', { name: 'Copy CI token' })).toBeVisible()

    // One tab per CI system, GitHub Actions first, with this project and this server in it.
    const tabs = dialog
      .getByRole('tab')
      .elements()
      .map((el) => el.textContent)
    expect(tabs).toEqual(['GitHub Actions', 'GitLab CI', 'Bitbucket Pipelines', 'Jenkins', 'Other'])
    const panel = dialog.getByRole('tabpanel')
    await expect.element(panel).toMatchTextContent(/CirCI project: acme\/checkout-flows/)
    await expect.element(panel).toMatchTextContent(new RegExp(`CIRCI_API_URL: ${location.origin}`))
    await expect.element(panel).not.toMatchTextContent(/circi_secret_token_value/)

    // The example is under the tabs, as wide as the dialog allows, and begins where they begin.
    const code = panel.element().querySelector('pre')!.getBoundingClientRect()
    expect(code.width).toBeGreaterThan(dialog.element().getBoundingClientRect().width * 0.7)
    for (const note of panel.element().querySelectorAll('p'))
      expect(note.getBoundingClientRect().top).toBeGreaterThanOrEqual(code.bottom)

    // Arrow keys move between the tabs; the panel follows.
    // Click (not `.focus()`) so the dialog's own focus handling has settled before the key press.
    await dialog.getByRole('tab', { name: 'GitHub Actions' }).click()
    await expect.poll(() => document.activeElement?.textContent).toBe('GitHub Actions')
    await userEvent.keyboard('{ArrowRight}')
    await expect
      .element(dialog.getByRole('tab', { name: 'GitLab CI' }))
      .toHaveAttribute('aria-selected', 'true')
    await expect.element(panel).toMatchTextContent(/visual:/)
    await dialog.getByRole('tab', { name: 'Other' }).click()
    await expect.element(panel).toMatchTextContent(/export CIRCI_TOKEN=circi_secret_token_value/)

    // Each example has its own copy button.
    const writeText = stubClipboard()
    await dialog.getByRole('button', { name: 'Copy Other example' }).click()
    await expect.poll(() => writeText.mock.calls.length).toBe(1)
    expect(writeText.mock.calls[0]?.[0]).toContain('npx @circi/cli upload ./screenshots --wait')
    await expect
      .element(dialog.getByRole('button', { name: 'Copy Other example' }))
      .toHaveTextContent('Copied')

    // It can't be dismissed by accident: no close button, and Escape does nothing.
    expect(page.getByRole('button', { name: 'Close' }).elements()).toHaveLength(0)
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).toBeVisible()

    // Done closes it for good: the token is gone from the page, and the project opens.
    await page.getByRole('button', { name: 'Done' }).click()
    // Named: the creation toast is a dialog too, and stays a few seconds.
    await expect
      .element(page.getByRole('dialog', { name: 'Project created' }))
      .not.toBeInTheDocument()
    expect(document.body.textContent).not.toContain('circi_secret_token_value')
    expect(router.state.location.pathname).toBe('/acme/checkout-flows')
  })

  it('sends the default branch and the repository in the one create call', async () => {
    const { api } = await open()
    await page.getByRole('textbox', { name: 'Name' }).fill('Checkout flows')
    await page.getByRole('textbox', { name: 'Default branch' }).fill('develop')
    await page.getByRole('combobox', { name: /Link a repository/ }).click()
    await page.getByRole('option', { name: 'acme/web' }).click()
    await page.getByRole('button', { name: 'Create project' }).click()
    const dialog = page.getByRole('dialog', { name: 'Project created' })
    await expect.element(dialog).toBeVisible()
    expect(api.of('POST')).toMatchObject([
      {
        method: 'POST',
        path: '/api/workspaces/acme/projects',
        body: {
          name: 'Checkout flows',
          defaultBranch: 'develop',
          repository: { integration: 'i1', ref: 'r1', name: 'acme/web' },
        },
      },
    ])
    expect(api.of('PATCH')).toHaveLength(0)
    expect(api.of('PUT')).toHaveLength(0)
    // A linked repository means the pull request's check is the gate.
    await expect
      .element(dialog)
      .toMatchTextContent(/the check on the pull request is the merge gate/)
  })

  it('creates nothing and keeps the form when the server refuses the repository', async () => {
    const { api } = await open()
    api.set('POST /api/workspaces/acme/projects', {
      status: 400,
      body: { error: 'repository: not a git integration of this workspace' },
    })
    await page.getByRole('textbox', { name: 'Name' }).fill('Checkout flows')
    await page.getByRole('combobox', { name: /Link a repository/ }).click()
    await page.getByRole('option', { name: 'acme/web' }).click()
    await page.getByRole('button', { name: 'Create project' }).click()
    // In the form (the failure toast says it too, so the page has the text twice: unscoped, this
    // matched both once the toast was up first, and waited out the test's timeout).
    const dialog = page.getByRole('dialog', { name: 'New project' })
    await expect.element(dialog.getByText(/not a git integration of this workspace/)).toBeVisible()
    await expect
      .element(dialog.getByRole('textbox', { name: 'Name' }))
      .toHaveValue('Checkout flows')
    // Once the toast is up too, the form's copy is still the one this finds.
    await expect.poll(() => page.getByText(/not a git integration/).elements()).toHaveLength(2)
    expect(dialog.getByText(/not a git integration/).elements()).toHaveLength(1)
  })

  it('creates in the chosen workspace', async () => {
    const { api } = await open()
    api.set('POST /api/workspaces/globex/projects', {
      body: {
        project: { slug: 'portal', name: 'Portal', color: 'plum', icon: null },
        token: 'circi_t',
      },
    })
    await page.getByRole('combobox', { name: 'Workspace' }).click()
    await page.getByRole('option', { name: 'Globex' }).click()
    await page.getByRole('textbox', { name: 'Name' }).fill('Portal')
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect.element(page.getByRole('dialog', { name: 'Project created' })).toBeVisible()
    expect(api.of('POST')[0]).toMatchObject({ path: '/api/workspaces/globex/projects' })
  })

  it("shows the server's refusal and keeps the form", async () => {
    const { api } = await open()
    api.set('POST /api/workspaces/acme/projects', {
      status: 400,
      body: { error: 'Name is too long' },
    })
    await page.getByRole('textbox', { name: 'Name' }).fill('x'.repeat(300))
    await page.getByRole('button', { name: 'Create project' }).click()
    await expect.element(page.getByRole('alert')).toHaveTextContent('Name is too long')
    await expect.element(page.getByRole('dialog', { name: 'New project' })).toBeVisible()
  })

  it('closes with Cancel and Escape before anything is created', async () => {
    await open()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await expect.poll(() => openDialogs()).toHaveLength(0)
    await page.getByRole('button', { name: 'New project' }).first().click()
    await userEvent.keyboard('{Escape}')
    await expect.poll(() => openDialogs()).toHaveLength(0)
  })
})
