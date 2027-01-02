import { beforeEach, describe, expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { json } from '#test/support/fetch.ts'
import { drawerOf, heading, openNextApp, pane, PHONE, sheetOf } from '#test/support/next-app.tsx'
import { expectNoSidewaysScroll } from '#test/support/overflow.ts'

import { nextRoutes } from '../../../visual/next-data.ts'

const INSIGHTS = '/workspaces/acme/insights'
const ANSWER = 'GET /api/workspaces/acme/insights'

let routes: Record<string, unknown>
beforeEach(() => {
  routes = nextRoutes()
})
const open = (url = INSIGHTS, size?: [number, number]) => openNextApp(url, routes, size)
const card = (name: string) => pane().getByText(name, { exact: true }).first()

describe('a report', () => {
  it.each([
    ['speed', 'Review speed', 'Time to decision', 'Storage by project'],
    ['outcomes', 'Outcomes', 'Why builds failed', 'Time to decision'],
    ['waiting', 'Waiting for review', 'Oldest waiting builds', 'Time to decision'],
    ['flaky', 'Flaky screenshots', 'Flakiest screenshots', 'Time to decision'],
    ['projects', 'Projects', 'Storage by project', 'Time to decision'],
    ['reviewers', 'Reviewer load', 'Reviewer load', 'Time to decision'],
  ])('%s has its own address and only its own cards', async (id, title, has, hasNot) => {
    await open(`${INSIGHTS}?report=${id}`)
    await expect.element(heading(title)).toBeVisible()
    await expect.element(card(has)).toBeInTheDocument()
    await expect.element(pane().getByText(hasNot, { exact: true })).not.toBeInTheDocument()
  })

  it('every chart has a name with its figures, and a table', async () => {
    await open(`${INSIGHTS}?report=speed`)
    await expect.element(card('Time to decision')).toBeInTheDocument()
    const charts = [...document.querySelectorAll('#content [role="img"][class*="_plot_"]')]
    expect(charts.length).toBeGreaterThanOrEqual(3)
    for (const chart of charts) expect(chart.getAttribute('aria-label')).toMatch(/Latest: .*\d/)
    await pane()
      .getByRole('button', { name: /View.*table/ })
      .first()
      .click()
    await expect.element(pane().getByRole('table').first()).toBeVisible()
  })

  it("shows a bar's figures under the pointer and after a tap", async () => {
    await open(`${INSIGHTS}?report=speed`)
    await expect.element(card('Median time to first review')).toBeInTheDocument()
    const slot = document.querySelector('#content [class*="_slot_"]')!
    await userEvent.hover(slot)
    await expect.poll(() => document.querySelector('#content [class*="_tip_"]')).not.toBeNull()
    await userEvent.hover(heading('Review speed'))
    await expect.poll(() => document.querySelector('#content [class*="_tip_"]')).toBeNull()
    slot.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'touch', bubbles: true }))
    await expect.poll(() => document.querySelector('#content [class*="_tip_"]')).not.toBeNull()
  })
})

describe('its filters', () => {
  it('are kept as another report opens', async () => {
    const { search } = await open(`${INSIGHTS}?report=speed`)
    await drawerOf('Insights').getByRole('button', { name: '90 days' }).click()
    await expect.poll(search).toMatchObject({ report: 'speed', range: 90 })
    await drawerOf('Insights')
      .getByRole('link', { name: /Outcomes/ })
      .click()
    await expect.poll(search).toMatchObject({ report: 'outcomes', range: 90 })
  })

  it.each([320, 390])('are all in sight in the sheet at %ipx', async (width) => {
    const { search } = await open(INSIGHTS, [width, 844])
    await pane().getByRole('button', { name: 'All projects, 30 days' }).click()
    const days = sheetOf('Insights').getByRole('button', { name: '90 days' })
    await expect.element(days).toBeVisible()
    await expect
      .poll(() => Math.ceil(days.element().getBoundingClientRect().right))
      .toBeLessThanOrEqual(width)
    expect(days.element().scrollWidth).toBeLessThanOrEqual(days.element().clientWidth + 1)
    await days.click()
    await expect.poll(search).toMatchObject({ range: 90 })
  })
})

it.each(['', '?report=speed', '?report=outcomes', '?report=projects', '?report=flaky'])(
  'fits a phone: %s',
  async (search) => {
    await open(`${INSIGHTS}${search}`, [320, PHONE[1]])
    await expect
      .element(
        pane()
          .getByText(/View.*table|last 30 days/)
          .first(),
      )
      .toBeInTheDocument()
    expectNoSidewaysScroll()
  },
)

it('offers to try again when it cannot load', async () => {
  const good = routes[ANSWER]
  routes[ANSWER] = () => json({ error: 'The server is busy' }, 500)
  await open()
  const again = pane().getByRole('button', { name: 'Try again' })
  await expect.element(again).toBeVisible()
  routes[ANSWER] = good
  await again.click()
  await expect.element(page.getByRole('list', { name: 'Summary' })).toBeVisible()
})
