import { beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { shotBadge } from '#features/builds/review-model.ts'
import { keys } from '#lib/query-keys.ts'
import { settled } from '#test/support/settled.ts'

import { detail, fakeBuildApi, renderBuild, shot } from './fake-build-api.tsx'

// Every row works its badge out once each time it draws: the count of calls is the count of draws.
vi.mock('#features/builds/review-model.ts', { spy: true })

const COUNT = 120
const names = Array.from({ length: COUNT }, (_, i) => `screen ${String(i).padStart(3, '0')}`)
const row = (name: string) =>
  page
    .getByRole('navigation', { name: 'Screenshots' })
    .getByRole('link', { name: new RegExp(name) })
const draws = () => vi.mocked(shotBadge).mock.calls.length

beforeEach(async () => {
  await page.viewport(1280, 800)
  fakeBuildApi(detail({}, { diffs: names.map((name) => shot(name, 'changed')) }))
})

describe('a long list of screenshots', () => {
  it('draws only the rows that change when j moves on', async () => {
    const { router } = await renderBuild()
    await expect.element(row('screen 000')).toHaveAttribute('data-selected')
    await settled()
    const before = draws()
    expect(before).toBeGreaterThanOrEqual(COUNT)
    await userEvent.keyboard('j')
    await expect.element(row('screen 001')).toHaveFocus()
    await userEvent.keyboard('j')
    await expect.element(row('screen 002')).toHaveAttribute('aria-current', 'page')
    expect(router.state.location.search).toEqual({ shot: 'screen 002' })
    // The row left and the row reached, for each press (and a spare for the viewer).
    expect(draws() - before).toBeLessThan(10)
  })

  it('keeps every row in the page, as a link that carries the compare mode', async () => {
    await renderBuild()
    await expect.element(row('screen 119')).toBeInTheDocument()
    await userEvent.keyboard('2')
    await expect
      .element(row('screen 119'))
      .toHaveAttribute('href', '/acme/web-app/builds/7?mode=diff&shot=screen+119')
  })

  it("opens the menu of the row that was right-clicked, and leaves the group's header alone", async () => {
    const { router } = await renderBuild()
    await row('screen 004').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Open', exact: true }).click()
    await vi.waitFor(() => expect(router.state.location.search).toEqual({ shot: 'screen 004' }))
    await expect.element(page.getByRole('menu')).not.toBeInTheDocument()
    await row('screen 002').click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Approve' }).click()
    await expect.element(page.getByText('Approved screen 002')).toBeVisible()
    await page.getByRole('button', { name: /^Changed/ }).click({ button: 'right' })
    expect(page.getByRole('menu').elements()).toHaveLength(0)
  })
})

describe('the menu of a row', () => {
  it('closes when its screenshot leaves the group, instead of turning to another', async () => {
    const api = fakeBuildApi(
      detail({}, { diffs: ['a1', 'b1', 'c1'].map((n) => shot(n, 'changed')) }),
    )
    const { queryClient } = await renderBuild()
    await row('b1').click({ button: 'right' })
    await expect.element(page.getByRole('menuitem', { name: 'Approve' })).toBeVisible()
    api.flaky = [
      {
        name: 'b1',
        changedIn: 5,
        reason: {
          kind: 'flip_flop',
          flipFlop: { count: 3, threshold: 3, window: 10, returns: [] },
        },
      },
    ]
    await queryClient.invalidateQueries({ queryKey: keys.flaky('acme', 'web-app') })
    await expect.element(page.getByRole('button', { name: /^Flaky/ })).toBeInTheDocument()
    await expect.element(page.getByRole('menu')).not.toBeInTheDocument()
  })

  it("doesn't open between two rows", async () => {
    await renderBuild()
    await expect.element(row('screen 001')).toBeVisible()
    const list = row('screen 001').element().closest('[data-row-id]')?.parentElement
    list?.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 200 }),
    )
    await settled()
    expect(page.getByRole('menu').elements()).toHaveLength(0)
    await row('screen 001').click({ button: 'right' })
    await expect.element(page.getByRole('menu')).toBeVisible()
  })
})
