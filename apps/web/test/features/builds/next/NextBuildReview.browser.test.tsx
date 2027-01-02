import type { Build, Comment, Review } from '@circi/api'
import { createMemoryHistory } from '@tanstack/react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { createAppRouter } from '#app/router.tsx'
import { LOOK_MS } from '#features/builds/next/review/use-looked.ts'
import { useNextReviewStore } from '#lib/stores/next-review-store.ts'
import { useReviewQueueStore } from '#lib/stores/review-queue-store.ts'
import { expectNoSidewaysScroll } from '#test/support/overflow.ts'
import { expectOnePrimaryPerArea } from '#test/support/primary-buttons.ts'
import { renderPage } from '#test/support/render.tsx'

import { nextRoutes } from '../../../../visual/next-data.ts'
import { decision, detail, type FakeApi, fakeBuildApi, image, shot } from '../fake-build-api.tsx'
import { footprint } from './fake-builds.ts'

const WIDE: [number, number] = [1440, 900]
const PHONE: [number, number] = [390, 844]
const URL = '/acme/web-app/builds/7'

/** A screenshot whose images load (the test server draws the ones named `pic-…`). */
const pictured = (
  name: string,
  status: NonNullable<Build.DiffItem['status']>,
  over: Partial<Build.DiffItem> = {},
) => {
  const id = name.replace(/\W+/g, '-')
  const changed = status === 'changed'
  return shot(name, status, {
    head:
      status === 'removed'
        ? null
        : { ...image(`pic-head-${id}`, 1280, 960), thumbnail: null, metadata: {} },
    base: status === 'added' ? null : { ...image(`pic-base-${id}`, 1280, 960), thumbnail: null },
    diff: changed ? image(`pic-diff-${id}`, 1280, 960) : null,
    footprint: changed ? footprint(2, 9, 12, 3) : null,
    changedAreas: changed
      ? [
          [0.05, 0.1, 0.4, 0.1],
          [0.05, 0.6, 0.4, 0.2],
        ]
      : null,
    ...over,
  })
}

const shots = () => [
  pictured('checkout/payment', 'changed'),
  pictured('checkout/address', 'changed'),
  pictured('home', 'added'),
  pictured('pricing', 'unchanged'),
  pictured('about', 'unchanged'),
]

const comment = (over: Partial<Comment.Item>): Comment.Item => ({
  id: 'c1',
  parentId: null,
  snapshotName: 'checkout/payment',
  region: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
  regionSide: 'current',
  body: 'The total moved',
  author: { id: 'u2', name: 'Grace Hopper', image: null },
  createdAt: new Date().toISOString(),
  editedAt: null,
  deletedAt: null,
  mine: false,
  canDelete: false,
  ...over,
})

async function open({
  url = URL,
  viewport = WIDE,
  data = detail({ title: 'Redesign the checkout' }, { diffs: shots() }),
  setup = () => {},
  routes = {},
}: {
  url?: string
  viewport?: [number, number]
  data?: Build.Detail
  setup?: (api: FakeApi) => void
  routes?: Record<string, unknown>
} = {}) {
  const api = fakeBuildApi(data, { ...nextRoutes(), ...routes })
  setup(api)
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [url] }) })
  const rendered = await renderPage(null, { router, design: 'next', viewport })
  await expect.element(page.getByRole('navigation', { name: 'Build', exact: true })).toBeVisible()
  // A and R answer once a screenshot has been on screen for a moment.
  await new Promise((resolve) => setTimeout(resolve, LOOK_MS + 50))
  return { ...rendered, router, api }
}

const key = (keys: string) => userEvent.keyboard(keys)
/** Presses A once the screenshot is in sight: before that it only says so. */
const approve = async () => {
  await expect.poll(() => stage()?.hasAttribute('data-steady')).toBe(true)
  await key('a')
}
const button = (name: string | RegExp) => page.getByRole('button', { name, exact: true })
const stage = () => document.querySelector<HTMLElement>('[data-stage]')
const shown = () => stage()?.getAttribute('aria-label')
const current = () =>
  document.querySelector('[data-strip] [aria-current]')?.getAttribute('title') ?? undefined
const drawer = (name: string) => page.getByRole('complementary', { name })
const decisions = (api: FakeApi) =>
  api.reviews.map((r): { snapshotNames: string[]; decision: string; reason?: string } =>
    JSON.parse(r),
  )
const ready = () => expect.poll(shown).toBe('checkout/payment')
/** Every image of the stage has loaded, and has been looked at for a moment. */
const looked = async () => {
  await expect
    .poll(() => [...(stage()?.querySelectorAll('img') ?? [])].every((i) => i.naturalWidth > 0))
    .toBe(true)
  await new Promise((resolve) => setTimeout(resolve, 400))
}
const images = () =>
  [...(stage()?.querySelectorAll<HTMLElement>('[data-viewport]') ?? [])].map(
    (el) => el.getBoundingClientRect().width,
  )

/** The baseline lying over this build, and what the picture says it is. */
const over = () => stage()?.querySelector('[data-on]')?.tagName
const caption = () => stage()?.querySelectorAll('figcaption')[1]?.textContent
const views = () => [...(stage()?.querySelectorAll('[data-viewport]') ?? [])]
const write = () => page.getByRole('textbox', { name: 'Comment' })

afterEach(() => vi.restoreAllMocks())

describe('the stage', () => {
  it('opens on the first screenshot to decide, both images about 600 px wide', async () => {
    await open()
    await ready()
    await expect
      .element(page.getByRole('heading', { level: 1 }))
      .toHaveTextContent('#7 Redesign the checkout')
    await expect.poll(images).toHaveLength(2)
    const [base, head] = images()
    expect(base).toBeGreaterThan(560)
    expect(head).toBe(base)
    expect(page.getByRole('complementary').elements()).toHaveLength(0)
    expectOnePrimaryPerArea()
  })

  it('says Build #7 when nothing says what it changes', async () => {
    await open({ data: detail({}, { diffs: shots() }) })
    await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Build #7')
  })

  it('shows the baseline in place while Space is held, and says so', async () => {
    await open()
    await ready()
    await expect.poll(caption).toContain('This build')
    await key('{ >}')
    await expect.poll(over).toBe('IMG')
    expect(caption()).toContain('Baseline')
    await key('{/ }')
    await expect.poll(over).toBeUndefined()
    expect(caption()).toContain('This build')
  })

  it('shows this build again when the window loses the focus with Space held', async () => {
    await open()
    await ready()
    await key('{ >}')
    await expect.element(button('Flip to the baseline')).toHaveAttribute('aria-pressed', 'true')
    window.dispatchEvent(new Event('blur'))
    await expect.element(button('Flip to the baseline')).toHaveAttribute('aria-pressed', 'false')
    await key('{/ }')
  })

  it('compares as diff and slider, with their own keys', async () => {
    const { router } = await open()
    await ready()
    await key('2')
    await expect.element(page.getByAltText('Changed pixels of checkout/payment')).toBeVisible()
    const mix = page.getByRole('slider', { name: 'How much of this build shows' })
    await expect.element(mix).toHaveAttribute('aria-valuenow', '30')
    await key(']')
    await expect.element(mix).toHaveAttribute('aria-valuenow', '40')
    await key('3')
    const divider = page.getByRole('slider', {
      name: 'Divider between the baseline and this build',
    })
    await expect.element(divider).toHaveAttribute('aria-valuenow', '50')
    await key('[BracketLeft]')
    await expect.element(divider).toHaveAttribute('aria-valuenow', '60')
    expect(router.state.location.search).toMatchObject({ mode: 'slider' })
    await button('Side by side').click()
    await expect.poll(images).toHaveLength(2)
  })

  it('zooms to the real size, scrolls both images together, and fits again', async () => {
    await open()
    await ready()
    await key('z')
    await expect.element(button('100%')).toBeVisible()
    const [base, head] = views()
    expect(base!.scrollWidth).toBe(1280)
    base!.scrollTo(200, 100)
    await expect.poll(() => [head!.scrollLeft, head!.scrollTop]).toEqual([200, 100])
    await key('=')
    await expect.element(button('150%')).toBeVisible()
    await key('z')
    await expect.element(button('Fit')).toBeVisible()
  })

  it('steps through the changed areas with N and the seam, and goes back to all with Esc', async () => {
    await open()
    await ready()
    await expect.element(page.getByRole('button', { name: '2 areas' })).toBeVisible()
    await key('n')
    await expect.element(page.getByRole('button', { name: '1 of 2' })).toBeVisible()
    await expect.element(button('Changed band 1 of 2')).toHaveAttribute('aria-pressed', 'true')
    await key('{Shift>}N{/Shift}')
    await expect.element(page.getByRole('button', { name: '2 areas' })).toBeVisible()
    await button('Changed band 2 of 2').click()
    await expect.element(page.getByRole('button', { name: '2 of 2' })).toBeVisible()
    // After a press on the seam the keys are the stage's.
    expect(document.activeElement).toBe(stage())
    await key('{Escape}')
    await expect.element(page.getByRole('button', { name: '2 areas' })).toBeVisible()
  })

  it('brings the area to the middle of the zoomed images', async () => {
    await open()
    await ready()
    await key('z')
    await expect.element(button('100%')).toBeVisible()
    await key('{Shift>}N{/Shift}')
    await expect
      .poll(() => stage()!.querySelector('[data-viewport]')!.scrollTop)
      .toBeGreaterThan(200)
  })

  it('remembers whether the changed areas are outlined', async () => {
    await open()
    await ready()
    await expect.poll(() => stage()!.querySelectorAll('i').length).toBe(4)
    await key('o')
    await expect.poll(() => stage()!.querySelectorAll('i').length).toBe(0)
    expect(useNextReviewStore.getState().outlines).toBe(false)
  })

  it('shows one image, and why, for a screenshot with nothing to compare', async () => {
    await open({ url: `${URL}?shot=home` })
    await expect.element(page.getByText('New. There is no baseline yet.')).toBeVisible()
    expect(images()).toHaveLength(1)
    expect(button('Diff').elements()).toHaveLength(0)
  })

  it("says why a screenshot couldn't be read, and offers no decision", async () => {
    await open({
      data: detail(
        {},
        {
          diffs: [
            shot('broken', 'failed', { errorMessage: "Couldn't read this image: not a PNG." }),
          ],
        },
      ),
    })
    await expect.element(page.getByRole('heading', { name: "Couldn't read broken" })).toBeVisible()
    await expect.element(page.getByText('No decision needed')).toBeVisible()
    await expect
      .element(page.getByText("1 screenshot couldn't be read", { exact: false }))
      .toBeVisible()
    // No picture that the browser would draw as broken.
    expect(document.querySelectorAll('[data-strip] img')).toHaveLength(0)
  })
})

describe('a build that a newer one replaced', () => {
  for (const viewport of [
    [1440, 900],
    [390, 844],
  ] as [number, number][]) {
    it(`says by which, and can still be decided, at ${viewport[0]} px`, async () => {
      await open({ data: detail({}, { replacedBy: { number: 12 } }), viewport })
      const link = page.getByRole('link', { name: 'Replaced by #12' })
      await expect.element(link).toBeVisible()
      await expect.element(link).toHaveAttribute('href', '/acme/web-app/builds/12')
      await expect.element(button('Approve this screenshot')).toBeVisible()
    })
  }

  it('says nothing of it otherwise', async () => {
    await open()
    await ready()
    expect(page.getByText('Replaced by').elements()).toHaveLength(0)
  })
})

describe('the strip', () => {
  it('walks the screenshots with J and K, past the folded unchanged ones', async () => {
    await open()
    await ready()
    await key('j')
    await expect.poll(shown).toBe('checkout/address')
    await key('jjj')
    await expect.poll(shown).toBe('home')
    await key('k')
    await expect.poll(shown).toBe('checkout/address')
    await expect.poll(current).toBe('checkout/address')
    await button('Unchanged, 2').click()
    await key('jj')
    await expect.poll(shown).toBe('pricing')
    // Folding them again leaves the one on screen: back to the first to decide.
    await button('Unchanged, 2').click()
    await expect.poll(shown).toBe('checkout/payment')
  })

  it('moves with the arrows, and the focus with it', async () => {
    await open()
    await ready()
    document.querySelector<HTMLElement>('[data-strip] [aria-current]')!.focus()
    await key('{ArrowDown}')
    await expect.poll(shown).toBe('checkout/address')
    await expect.poll(() => document.activeElement?.getAttribute('title')).toBe('checkout/address')
  })

  it('lists full names with their groups, and remembers it', async () => {
    await open({
      setup: (api) => {
        api.comments = [comment({})]
      },
    })
    await ready()
    await button('Screenshot names').click()
    await expect.element(page.getByText('0 of 3 reviewed').first()).toBeVisible()
    await expect
      .element(
        page.getByRole('link', { name: 'checkout/payment, Changed, 1.2%, 1 comment thread' }),
      )
      .toBeVisible()
    expect(useNextReviewStore.getState().names).toBe(true)
  })

  it('stays small with 2,000 screenshots, and reaches the last one', async () => {
    const many = Array.from({ length: 2000 }, (_, i) =>
      shot(`screen/${String(i).padStart(4, '0')}`, 'changed', {
        footprint: footprint(2, 9, 12, 3),
      }),
    )
    await open({ data: detail({}, { diffs: many }), url: `${URL}?shot=screen/1999` })
    await expect.poll(current).toBe('screen/1999')
    expect(document.querySelectorAll('[data-strip] a').length).toBeLessThan(40)
    await key('k')
    await expect.poll(shown).toBe('screen/1998')
  })
})

describe('decisions', () => {
  it('approves with A, moves on, and leaves the focus on the stage', async () => {
    const { api } = await open()
    await ready()
    await page.getByRole('button', { name: 'Approve this screenshot' }).click()
    await expect.poll(shown).toBe('checkout/address')
    expect(document.activeElement).toBe(stage())
    // Another press of Enter or Space decides nothing.
    await key('{Enter}')
    await key(' ')
    await expect
      .poll(() => decisions(api))
      .toEqual([{ snapshotNames: ['checkout/payment'], decision: 'approved' }])
    await approve()
    await expect.poll(() => decisions(api).at(-1)?.snapshotNames).toEqual(['checkout/address'])
  })

  it('goes back to the screenshot when its decision is undone', async () => {
    const { api } = await open()
    await ready()
    await approve()
    await expect.poll(shown).toBe('checkout/address')
    await button('Undo').click()
    await expect.poll(() => api.undos).toHaveLength(1)
    await expect.poll(shown).toBe('checkout/payment')
    await expect
      .element(page.getByRole('button', { name: 'Approve this screenshot' }))
      .toBeVisible()
  })

  it('says when an undo comes too late', async () => {
    await open({
      setup: (api) => {
        api.undoRefusal = 'Someone has decided this again since'
      },
    })
    await ready()
    await approve()
    await button('Undo').click()
    await expect
      .element(page.getByText('Someone has decided this again since', { exact: false }).first())
      .toBeVisible()
    await expect.poll(shown).toBe('checkout/address')
  })

  it('asks why before rejecting, beside the screenshot', async () => {
    const { api } = await open()
    await ready()
    await key('r')
    const form = page.getByRole('dialog', { name: 'Why are you rejecting checkout/payment?' })
    await expect.element(form.getByRole('textbox')).toHaveFocus()
    expectOnePrimaryPerArea()
    // Letters typed in it are the reason's: none of them is a shortcut.
    await approve()
    await key('j')
    expect(shown()).toBe('checkout/payment')
    await key('{Meta>}{Enter}{/Meta}')
    await expect
      .poll(() => decisions(api))
      .toEqual([{ snapshotNames: ['checkout/payment'], decision: 'rejected', reason: 'aj' }])
    await expect.poll(shown).toBe('checkout/address')
    expect(form.elements()).toHaveLength(0)
  })

  it('cancels the form with Esc and decides nothing', async () => {
    const { api } = await open()
    await ready()
    await key('r')
    await expect.element(page.getByRole('dialog')).toBeVisible()
    await key('{Escape}')
    await expect.poll(() => page.getByRole('dialog').elements()).toHaveLength(0)
    expect(document.activeElement).toBe(stage())
    expect(api.reviews).toEqual([])
    expect(shown()).toBe('checkout/payment')
  })

  it("keeps a decision that wasn't saved, with its reason, to try again", async () => {
    const { api } = await open({
      setup: (state) => {
        state.reviewError = 'Down for a moment'
      },
    })
    await ready()
    await key('r')
    await page.getByRole('textbox').fill('Wrong color')
    await key('{Meta>}{Enter}{/Meta}')
    const bar = page.getByRole('group', { name: 'Not saved' })
    await expect.element(bar.getByText('Not saved: Rejected checkout/payment')).toBeVisible()
    await expect
      .poll(() => document.querySelector('[data-strip] [title="checkout/payment"]')?.ariaLabel)
      .toBe('checkout/payment, Changed, 1.2%')
    api.reviewError = null
    await bar.getByRole('button', { name: 'Try again' }).click()
    await expect
      .poll(() => decisions(api))
      .toEqual([
        { snapshotNames: ['checkout/payment'], decision: 'rejected', reason: 'Wrong color' },
      ])
    await expect.poll(() => bar.elements()).toHaveLength(0)
  })

  it('says when there is no connection, and that nothing is saved meanwhile', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    await open()
    await ready()
    await expect.element(page.getByText("You're offline.")).toBeVisible()
    online.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await expect.poll(() => page.getByText("You're offline.").elements()).toHaveLength(0)
  })

  it('asks before approving all when some were never looked at, and approves those it named', async () => {
    const { api } = await open()
    await ready()
    await looked()
    await key('{Shift>}A{/Shift}')
    const dialog = page.getByRole('alertdialog', { name: 'Approve all 3 screenshots?' })
    await expect.element(dialog.getByText("You haven't looked at 2 of them yet.")).toBeVisible()
    expect(api.reviews).toEqual([])
    await dialog.getByRole('button', { name: 'Approve all' }).click()
    await expect
      .poll(() => decisions(api).map((d) => d.snapshotNames.toSorted()))
      .toEqual([['checkout/address', 'checkout/payment', 'home']])
  })

  it("doesn't approve a screenshot that changed while the question was open", async () => {
    const { api, queryClient } = await open()
    await ready()
    await key('{Shift>}A{/Shift}')
    const dialog = page.getByRole('alertdialog')
    await expect.element(dialog).toBeVisible()
    api.build = {
      ...api.build,
      diffs: api.build.diffs.map((d) =>
        d.name === 'home'
          ? { ...d, id: 'again', head: { ...d.head!, sha256: 'pic-head-other' } }
          : d,
      ),
    }
    await queryClient.invalidateQueries()
    await expect.poll(() => queryClient.isFetching()).toBe(0)
    await dialog.getByRole('button', { name: 'Approve all' }).click()
    await expect
      .poll(() => decisions(api)[0]?.snapshotNames.toSorted())
      .toEqual(['checkout/address', 'checkout/payment'])
  })

  it('approves all at once after every one was looked at', async () => {
    const { api } = await open()
    await ready()
    await looked()
    await key('j')
    await expect.poll(shown).toBe('checkout/address')
    await looked()
    await key('j')
    await expect.poll(shown).toBe('home')
    await looked()
    await key('{Shift>}A{/Shift}')
    await expect.poll(() => decisions(api)[0]?.snapshotNames).toHaveLength(3)
    await expect.element(page.getByText('All 3 reviewed')).toBeVisible()
  })

  it('shows who decided, and offers only the other decision', async () => {
    await open({
      data: detail(
        {},
        {
          diffs: [
            pictured('home', 'changed', { review: decision('approved') }),
            pictured('b', 'changed'),
          ],
        },
      ),
      url: `${URL}?shot=home`,
    })
    await expect.element(page.getByText('by Ada Lovelace')).toBeVisible()
    await expect.element(page.getByRole('button', { name: 'Reject this screenshot' })).toBeVisible()
    expect(page.getByRole('button', { name: 'Approve this screenshot' }).elements()).toHaveLength(0)
  })

  it('refuses a key about a screenshot that somebody else took away', async () => {
    const { api, queryClient } = await open({ url: `${URL}?shot=checkout/address` })
    await expect.poll(shown).toBe('checkout/address')
    api.build = {
      ...api.build,
      diffs: api.build.diffs.filter((d) => d.name !== 'checkout/address'),
    }
    await queryClient.invalidateQueries()
    await expect.poll(shown).not.toBe('checkout/address')
    await approve()
    await expect
      .element(
        page.getByText('That screenshot is no longer in this build.', { exact: false }).first(),
      )
      .toBeVisible()
    expect(api.reviews).toEqual([])
  })
})

describe('comments', () => {
  it('comments on the screenshot on screen, and Esc gives the focus back to the stage', async () => {
    const { api } = await open()
    await ready()
    await key('c')
    await expect.element(write()).toHaveFocus()
    await key('Looks off{Meta>}{Enter}{/Meta}')
    await expect
      .poll(() => api.commentPosts)
      .toEqual([{ body: 'Looks off', snapshotName: 'checkout/payment' }])
    await expect.element(write()).toHaveValue('')
    await key('{Escape}')
    await expect.poll(() => document.activeElement).toBe(stage())
    await key('{Escape}')
    await expect.poll(() => drawer('Comments').elements()).toHaveLength(0)
    expect(document.activeElement).toBe(stage())
  })

  it('keeps a comment with the screenshot it was started on', async () => {
    const { api } = await open()
    await ready()
    await key('c')
    await key('About payment')
    document.querySelector<HTMLElement>('[data-strip] [title="home"]')!.click()
    await expect.poll(shown).toBe('home')
    await expect.element(drawer('Comments').getByText('On checkout/payment')).toBeVisible()
    await drawer('Comments')
      .getByRole('button', { name: /^Comment/ })
      .last()
      .click()
    await expect.poll(() => api.commentPosts[0]?.snapshotName).toBe('checkout/payment')
  })

  it('keeps what was typed when the drawer is closed', async () => {
    await open()
    await ready()
    await key('c')
    await key('Half a thought')
    await button('Close').click()
    await expect.poll(() => drawer('Comments').elements()).toHaveLength(0)
    await key('c')
    await expect.element(write()).toHaveValue('Half a thought')
  })

  it('pins a comment to a region drawn with the mouse', async () => {
    const { api } = await open()
    await ready()
    const target = stage()!.querySelectorAll<HTMLElement>('[data-draws]')[1]!
    const box = target.getBoundingClientRect()
    const at = (x: number, y: number) => ({
      clientX: box.left + box.width * x,
      clientY: box.top + box.height * y,
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      bubbles: true,
    })
    target.setPointerCapture = () => {}
    target.dispatchEvent(new PointerEvent('pointerdown', at(0.25, 0.25)))
    await expect.poll(() => stage()!.querySelector('[data-testid="region-layer"]')).not.toBeNull()
    target.dispatchEvent(new PointerEvent('pointermove', at(0.5, 0.5)))
    await expect.poll(() => stage()!.querySelector('[data-pending]')).not.toBeNull()
    target.dispatchEvent(new PointerEvent('pointerup', at(0.5, 0.5)))
    await expect.element(write()).toHaveFocus()
    await expect.element(page.getByText('Pinned to a region of checkout/payment')).toBeVisible()
    await key('Here{Meta>}{Enter}{/Meta}')
    await expect
      .poll(() => api.commentPosts[0])
      .toMatchObject({
        body: 'Here',
        snapshotName: 'checkout/payment',
        regionSide: 'current',
      })
    expect(api.commentPosts[0]!.region!.x).toBeCloseTo(0.25, 1)
  })

  it('pins one with the keyboard, and no letter decides meanwhile', async () => {
    const { api } = await open()
    await ready()
    await key('p')
    const box = page.getByRole('group', { name: /^Region\. Arrow keys/ })
    await expect.element(box).toHaveFocus()
    await expect.element(page.getByText('240 × 150 at 520, 405')).toBeVisible()
    await key('{ArrowRight}{Shift>}{ArrowDown}{/Shift}a')
    await expect.element(page.getByText('240 × 160 at 530, 405')).toBeVisible()
    expect(api.reviews).toEqual([])
    await key('{Enter}')
    await expect.element(write()).toHaveFocus()
    await key('There{Meta>}{Enter}{/Meta}')
    await expect.poll(() => api.commentPosts[0]?.region?.x).toBeCloseTo(530 / 1280, 3)
  })

  it('pins one with a tap on a phone', async () => {
    const { api } = await open({ viewport: PHONE })
    await ready()
    await button('More actions').click()
    await page.getByRole('menuitem', { name: 'Pin a comment to a spot' }).click()
    await expect.element(page.getByText('240 × 150 at 520, 405')).toBeVisible()
    await page.getByAltText('checkout/payment in this build').click({ position: { x: 5, y: 5 } })
    await expect.element(page.getByText('240 × 150 at 0, 0')).toBeVisible()
    await page.getByRole('button', { name: 'Larger' }).click()
    await expect.element(page.getByText('240 × 150 at 0, 0')).not.toBeInTheDocument()
    await page.getByRole('button', { name: 'Comment here' }).click()
    await expect.element(write()).toHaveFocus()
    await write().fill('Here')
    await drawer('Comments')
      .getByRole('button', { name: /^Comment/ })
      .last()
      .click()
    await expect.poll(() => api.commentPosts[0]?.region).toMatchObject({ x: 0, y: 0 })
  })

  it('cancels placing with Esc', async () => {
    await open()
    await ready()
    await key('p')
    await expect.element(page.getByRole('group', { name: 'Place a region' })).toBeVisible()
    await key('{Escape}')
    await expect
      .poll(() => page.getByRole('group', { name: 'Place a region' }).elements())
      .toHaveLength(0)
    expect(document.activeElement).toBe(stage())
  })

  it("opens a marker's thread, and a link to a comment its screenshot", async () => {
    await open({
      url: `${URL}?comment=c1`,
      setup: (api) => {
        api.comments = [comment({ snapshotName: 'home' })]
      },
    })
    await expect.poll(shown).toBe('home')
    await expect.element(drawer('Comments').getByText('The total moved')).toBeVisible()
    await button('Close').click()
    await page.getByRole('button', { name: 'Comment 1' }).click()
    await expect.element(drawer('Comments').getByText('The total moved')).toBeVisible()
  })

  it('comments on the build as a whole in its own tab', async () => {
    const { api } = await open()
    await ready()
    await page.getByRole('link', { name: 'Comments' }).click()
    await expect.element(write()).toHaveAttribute('placeholder', 'Comment on this build')
    await write().fill('Nice work')
    await key('{Meta>}{Enter}{/Meta}')
    await expect.poll(() => api.commentPosts).toEqual([{ body: 'Nice work' }])
  })
})

describe('the rest of the page', () => {
  it('opens Details with I, and closes it with Esc', async () => {
    await open()
    await ready()
    await key('i')
    await expect.element(drawer('Details').getByText('1.2% in 2 areas')).toBeVisible()
    await expect.element(drawer('Details').getByText('Nobody has decided yet.')).toBeVisible()
    await key('{Escape}')
    await expect.poll(() => drawer('Details').elements()).toHaveLength(0)
  })

  it('goes back to the builds with Esc once nothing is open', async () => {
    const { router } = await open({ routes: { 'GET /api/projects/acme/web-app': { builds: [] } } })
    await ready()
    await key('{Escape}')
    await expect.poll(() => router.state.location.pathname).toBe('/acme/web-app')
  })

  it('knows its place in the queue, and the next review once it is done', async () => {
    const base = nextRoutes()['GET /api/reviews']
    const list: Review.List =
      typeof base === 'function' ? base({ search: '?tab=for-you' }) : undefined
    const [first, , last] = list.requests
    const mine = {
      ...first!,
      id: 'mine',
      build: { ...first!.build, number: 7 },
      project: { ...first!.project, slug: 'web-app' },
    }
    const { router } = await open({
      routes: { 'GET /api/reviews': { tab: 'for-you', requests: [first, mine, last] } },
    })
    await ready()
    const place = page.getByRole('group', { name: 'Your review queue' })
    await expect.element(place.getByText('2 of 3')).toBeVisible()
    await key('{Shift>}J{/Shift}')
    await expect
      .poll(() => router.state.location.pathname)
      .toContain(`/builds/${last!.build.number}`)
  })

  it('opened from Reviews, it keeps that queue and Escape leads back to it', async () => {
    const from = '/workspaces/acme/reviews?tab=created'
    const builds = [5, 7, 3, 2].map((number) => ({
      workspace: 'acme',
      project: 'web-app',
      number,
    }))
    useReviewQueueStore.getState().setQueue({ builds, from })
    const { router } = await open({
      routes: { 'GET /api/reviews': { tab: 'for-you', requests: [] } },
    })
    await ready()
    const place = page.getByRole('group', { name: 'Your review queue' })
    await expect.element(place.getByText('2 of 4')).toBeVisible()
    await key('{Escape}')
    await expect.poll(() => router.state.location.href).toBe(from)
  })

  it('draws ignore regions for those who manage them', async () => {
    const { api } = await open({
      setup: (state) => {
        state.canManage = true
      },
    })
    await ready()
    await button('More actions').click()
    await page.getByRole('menuitemcheckbox', { name: 'Draw ignore regions' }).click()
    await expect.element(drawer('Details')).toBeVisible()
    await button('More actions').click()
    await page.getByRole('menuitem', { name: 'Place an ignore region' }).click()
    await key('{Enter}')
    await expect
      .poll(() => api.ignorePosts[0])
      .toMatchObject({
        name: 'checkout/payment',
        x: 520,
        y: 405,
        width: 240,
        height: 150,
      })
  })

  it('says that a build failed, has expired, or is empty', async () => {
    const view = await open({
      data: detail(
        { status: 'error', conclusion: null, errorMessage: 'The upload stopped' },
        { diffs: [] },
      ),
    })
    await expect.element(page.getByRole('heading', { name: 'This build failed' })).toBeVisible()
    await expect.element(page.getByText('The upload stopped')).toBeVisible()
    await view.screen.unmount()
    await open({ data: detail({ status: 'expired' }, { diffs: [] }) })
    await expect.element(page.getByText('This build has expired')).toBeVisible()
  })

  it('fits a phone: stacked images, both decisions in reach, the rest in the menu', async () => {
    const { api } = await open({ viewport: PHONE })
    await ready()
    await expect.poll(images).toHaveLength(2)
    const [base, head] = [...stage()!.querySelectorAll('figure')].map((f) =>
      f.getBoundingClientRect(),
    )
    expect(head!.top).toBeGreaterThan(base!.bottom - 1)
    const approveIt = page.getByRole('button', { name: 'Approve this screenshot' })
    expect(approveIt.element().getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    expectNoSidewaysScroll()
    await button('More actions').click()
    await page.getByRole('menuitem', { name: 'Details' }).click()
    await expect.element(drawer('Details')).toBeVisible()
    await button('Close').click()
    await approveIt.click()
    await expect.poll(() => api.reviews).toHaveLength(1)
  })

  it('fits 320 px', async () => {
    await open({ viewport: [320, 640] })
    await ready()
    await expect
      .element(page.getByRole('button', { name: 'Approve this screenshot' }))
      .toBeVisible()
    expectNoSidewaysScroll()
    const header = document.querySelector('[data-panel-header]')!
    expect(header.scrollWidth).toBe(header.clientWidth)
  })
})
