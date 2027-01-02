import type { Build } from '@circi/api'
import type { Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  type Account,
  addMemberViaCli,
  addProjectMembers,
  createUserViaCli,
} from '#clients/admin.ts'
import { signInThroughUi } from '#clients/browser.ts'
import { fullWorkspace, withSessionPage } from '#clients/people.ts'
import { type PendingBuildFixture, seedPendingBuild } from '#clients/seed-builds.ts'
import { useBrowser, useStack } from '#stack/vitest.ts'

const switchOn = (page: Page) =>
  page.addInitScript("window.localStorage.setItem('circi-design', 'next')")
const isOn = (page: Page) => page.evaluate<unknown>('document.documentElement.dataset.circiDesign')

/**
 * The most important path with the new design switched on (the rest of the suite runs with it
 * off): a reviewer signs in, opens the review from Inbox and approves, and the person who asked
 * sees it at once.
 */
describe('the new design, from a review request to the approval', () => {
  const ctx = useStack({ profile: 'default', setup: true })
  const browser = useBrowser()
  let fixture: PendingBuildFixture
  let reviewer: Account

  beforeAll(async () => {
    const { stack, setup } = ctx
    const { session, workspace } = setup
    ;[fixture, reviewer] = await Promise.all([
      seedPendingBuild(stack, session, workspace.slug, 'New design'),
      createUserViaCli(stack),
    ])
    await addMemberViaCli(stack, workspace.slug, reviewer.email)
    const { members } = await fullWorkspace(session, workspace.slug)
    const { userId } = members.find((m) => m.user.email === reviewer.email)!
    await addProjectMembers(session, workspace.slug, fixture.project.slug, [userId])
  })
  afterAll(async () => {
    await fixture.destroy()
  })

  it('a reviewer opens it from Inbox and approves; the other side sees it without a reload', async () => {
    const { stack, setup } = ctx
    const { page } = browser
    await switchOn(page)
    await signInThroughUi(page, stack.url, reviewer)
    expect(await isOn(page)).toBe('next')
    await page.goto(`${stack.url}/inbox`)

    await withSessionPage(browser.browser, setup.session, async (owner) => {
      await switchOn(owner)
      await owner.goto(`${stack.url}${fixture.path}`)
      await owner.getByRole('button', { name: 'Request review' }).click()
      await owner.getByRole('menuitem', { name: new RegExp(reviewer.name) }).click()

      // It arrives in the open Inbox, and Enter opens the review.
      const asked = page.getByText(`requested your review of build #${fixture.buildNumber}`)
      await asked.waitFor({ timeout: 10_000 })
      await page.keyboard.press('Enter')
      await page.waitForURL((url) => url.pathname.includes('/builds/'))
      const approve = page.getByRole('button', { name: 'Approve this screenshot' })
      await approve.waitFor()
      // A press in the first moments is taken for one meant for the page before: press until it counts.
      await expect
        .poll(
          async () => {
            if (await approve.isVisible()) await approve.click({ timeout: 1000 }).catch(() => {})
            return approve.isVisible()
          },
          { interval: 200, timeout: 10_000 },
        )
        .toBe(false)

      // Well inside the 30 second safety-net poll: the event stream brought it.
      await owner.getByText('Approved', { exact: true }).first().waitFor({ timeout: 10_000 })
    })
    const { build } = await setup.session.get<Build.Detail>(
      `/api/projects/${setup.workspace.slug}/${fixture.project.slug}/builds/${fixture.buildNumber}`,
    )
    expect(build.reviewStatus).toBe('approved')
  }, 60_000)
})
