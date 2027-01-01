import type { Build } from '@circi/api'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { approveBuild, createProject, type CreatedProject } from '#clients/admin.ts'
import { uploadOrThrow } from '#clients/upload.ts'
import { Repo } from '#github/git-repo.ts'
import { useBrowser, useStack } from '#stack/vitest.ts'

/**
 * The core loop on the real stack: the real CLI uploads a baseline on `main` and a changed build
 * from a pull request, the worker diffs, and a reviewer rejects, then approves, in the browser.
 */
/** Everything the dashboard stored in this browser's query cache, as one text (empty while there is none). */
const STORED_QUERIES = `new Promise((resolve) => {
  const open = indexedDB.open('circi-cache')
  // Before the dashboard has made its database: leave it to the dashboard, which adds the store.
  open.addEventListener('upgradeneeded', () => open.transaction.abort())
  open.addEventListener('error', () => resolve(''))
  open.addEventListener('success', () => {
    const db = open.result
    if (!db.objectStoreNames.contains('queries')) {
      db.close()
      resolve('')
      return
    }
    const all = db.transaction('queries').objectStore('queries').getAll()
    all.addEventListener('success', () => {
      db.close()
      resolve(all.result.join('\\n'))
    })
    all.addEventListener('error', () => {
      db.close()
      resolve('')
    })
  })
})`

describe('upload, diff and review (local-disk storage)', () => {
  const ctx = useStack({ profile: 'default', setup: true })
  const browser = useBrowser()
  let repo: Repo
  let project: CreatedProject
  let buildNumber: number

  beforeAll(async () => {
    repo = await Repo.create()
  })
  afterAll(async () => {
    await repo.destroy()
  })

  const detail = () =>
    ctx.setup.session.get<Build.Detail>(
      `/api/projects/${ctx.setup.workspace.slug}/${project.slug}/builds/${buildNumber}`,
    )

  it('a baseline on main passes and a changed pull request build is held for review', async () => {
    const { stack, setup } = ctx
    project = await createProject(setup.session, setup.workspace.slug, 'Web app')

    await repo.writeShots({ home: {}, login: { dot: { x: 40, y: 40 } } })
    await repo.commit('first')
    const baseline = await uploadOrThrow({ stack, token: project.token, repo, wait: true })
    // No baseline yet, so even on main the first build waits for someone to approve it.
    expect(baseline.exitCode).toBe(1)
    expect(baseline.status?.outcome).toMatchObject({ state: 'fail' })
    expect(baseline.status?.counts).toMatchObject({ added: 2, total: 2 })
    expect(
      (
        await ctx.setup.session.get<Build.Detail>(
          `/api/projects/${setup.workspace.slug}/${project.slug}/builds/${baseline.build.number}`,
        )
      ).build.reviewStatus,
    ).toBe('pending')
    await approveBuild(setup.session, setup.workspace.slug, project.slug, baseline.build.number)

    await repo.checkout('feature', { create: true })
    await repo.writeShots({ login: { dot: { x: 300, y: 200 } } })
    await repo.commit('move the button')
    const changed = await uploadOrThrow({
      stack,
      token: project.token,
      repo,
      wait: true,
      pr: { number: 12 },
    })
    expect(changed.exitCode).toBe(1)
    expect(changed.status?.counts).toMatchObject({ changed: 1, unchanged: 1 })
    expect(changed.status?.outcome).toMatchObject({ state: 'fail' })
    buildNumber = changed.build.number

    const d = await detail()
    expect(d.build).toMatchObject({ status: 'complete', reviewStatus: 'pending', prNumber: 12 })
    expect(d.diffs.find((x) => x.name === 'login')).toMatchObject({ status: 'changed' })
    expect(d.diffs.find((x) => x.name === 'home')).toMatchObject({ status: 'unchanged' })
  })

  it('rejecting through the UI asks first, then marks the snapshot and so the build rejected', async () => {
    const { stack, setup } = ctx
    const page = await browser.as(setup.session)
    await page.goto(`${stack.url}/${setup.workspace.slug}/${project.slug}/builds/${buildNumber}`)
    await page.getByRole('button', { name: 'Reject this screenshot' }).click()

    const dialog = page
      .locator('[role=dialog], [role=alertdialog]')
      .filter({ hasText: 'Reject login?' })
    await dialog.waitFor()
    // Cancelling changes nothing.
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await dialog.waitFor({ state: 'hidden' })
    expect((await detail()).build.reviewStatus).toBe('pending')

    // The project asks for a reason on reject (off by default): submitting without one keeps the
    // dialog open.
    // The page keeps what it drew on this device (a moment after drawing it): the settings as
    // they are now, with no reason required. They must not decide anything after the reload.
    await expect
      .poll(() => page.evaluate<string>(STORED_QUERIES))
      .toContain('"requireRejectReason":false')
    await setup.session.patch(`/api/projects/${setup.workspace.slug}/${project.slug}/settings`, {
      requireRejectReason: true,
    })
    // The reload draws the stored (old) settings first; the answer with the new ones is held back
    // until the empty reason has been refused, so the refusal can only come from not trusting the
    // stored copy. (A slow machine is exactly this: the answer arrives after the person clicked.)
    const answer = Promise.withResolvers<void>()
    await page.route('**/api/projects/*/*/settings', async (route) => {
      await answer.promise
      await route.continue()
    })
    await page.reload()
    await page.getByRole('button', { name: 'Reject this screenshot' }).click()
    await dialog.getByRole('button', { name: 'Reject', exact: true }).click()
    await dialog.getByRole('alert').waitFor()
    expect((await detail()).build.reviewStatus).toBe('pending')
    answer.resolve()
    await dialog.getByRole('textbox', { name: 'Reason' }).fill('The header moved by 12px')
    await dialog.getByRole('button', { name: 'Reject', exact: true }).click()

    await expect.poll(async () => (await detail()).build.reviewStatus).toBe('rejected')
    const d = await detail()
    expect(d.reviews[0]).toMatchObject({
      state: 'rejected',
      source: 'ui',
      userName: setup.account.name,
    })
    await page.getByText(`Rejected by ${setup.account.name}`).first().waitFor()
    // Only the opposite decision is offered now.
    // (polled: the dialog's own Reject button is still fading out when the banner appears)
    await expect
      .poll(() => page.getByRole('button', { name: 'Reject this screenshot' }).count())
      .toBe(0)
    await page.getByRole('button', { name: 'Approve this screenshot' }).waitFor()
  })

  it('approving through the UI changes the decision, and a re-run of the commit is approved at once', async () => {
    const { stack, setup } = ctx
    const page = await browser.as(setup.session)
    await page.goto(`${stack.url}/${setup.workspace.slug}/${project.slug}/builds/${buildNumber}`)
    await page.getByRole('button', { name: 'Approve this screenshot' }).click()

    await expect.poll(async () => (await detail()).build.reviewStatus).toBe('approved')
    expect((await detail()).reviews.map((r) => r.state)).toEqual(['approved', 'rejected'])
    await page.getByText(`Approved by ${setup.account.name}`).first().waitFor()

    // The same commit uploaded again (a CI re-run): its exact screenshots were approved, so the
    // new build is approved at once, by "rerun", and does not block the merge.
    const again = await uploadOrThrow({
      stack,
      token: project.token,
      repo,
      wait: true,
      pr: { number: 12 },
    })
    expect(again.build.number).toBeGreaterThan(buildNumber)
    expect(again.status?.outcome).toMatchObject({ state: 'pass' })
    const rerun = await ctx.setup.session.get<Build.Detail>(
      `/api/projects/${setup.workspace.slug}/${project.slug}/builds/${again.build.number}`,
    )
    expect(rerun.build.reviewStatus).toBe('approved')
    expect(rerun.reviews[0]).toMatchObject({ state: 'approved', source: 'rerun' })
    expect(again.exitCode).toBe(0)
  })
})
