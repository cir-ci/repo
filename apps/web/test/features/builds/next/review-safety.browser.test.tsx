import type { Build } from '@circi/api'
import { createMemoryHistory } from '@tanstack/react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { createAppRouter } from '#app/router.tsx'
import { LOOK_MS } from '#features/builds/next/review/use-looked.ts'
import { keys as queryKeys } from '#lib/query-keys.ts'
import { renderPage } from '#test/support/render.tsx'

import { nextRoutes } from '../../../../visual/next-data.ts'
import { decision, detail, type FakeApi, fakeBuildApi, image, shot } from '../fake-build-api.tsx'

/** What may be approved: only what the person saw, as they saw it, and nothing decided since. */
const ROOT = '/acme/web-app/builds/7'

let run = 0
/** A changed screenshot of 1280 by 960; `head` and `base` say how its images arrive. */
const changed = (name: string, { head = 'ok', base = 'ok' } = {}, over = {}) => {
  const file = (how: string, side: string) =>
    image(how === 'ok' ? `pic-${side}-${name}` : `pic-${how}-${side}-${name}-${run}`, 1280, 960)
  return shot(name, 'changed', {
    id: `id-${name}`,
    head: { ...file(head, 'head'), thumbnail: null, metadata: {} },
    base: { ...file(base, 'base'), thumbnail: null },
    diff: image(`pic-diff-${name}`, 1280, 960),
    changedAreas: [[0.1, 0.1, 0.2, 0.1]],
    ...over,
  })
}

async function open(
  diffs: Build.DiffItem[],
  {
    url = ROOT,
    viewport = [1440, 900] as [number, number],
    /** Wait until A answers. */
    settle = true,
    setup = (_api: FakeApi) => {},
    routes = {},
  } = {},
) {
  const api = fakeBuildApi(detail({ title: 'Safe' }, { diffs }), { ...nextRoutes(), ...routes })
  setup(api)
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [url] }) })
  const rendered = await renderPage(null, { router, design: 'next', viewport })
  await expect.poll(stage).not.toBeNull()
  if (settle) await wait(LOOK_MS + 50)
  return { ...rendered, router, api }
}

const stage = () => document.querySelector<HTMLElement>('[data-stage]')
const shown = () => stage()?.getAttribute('aria-label')
const key = (keys: string) => userEvent.keyboard(keys)
const says = (text: string | RegExp) =>
  expect.element(page.getByText(text).first(), { timeout: 4000 }).toBeVisible()
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const approve = () => page.getByRole('button', { name: 'Approve this screenshot' })
const sent = (api: FakeApi) =>
  api.reviews.map((r): { snapshotNames: string[]; decision: string; reason?: string } =>
    JSON.parse(r),
  )
const loaded = () =>
  expect
    .poll(
      () => {
        const images = [...(stage()?.querySelectorAll('img') ?? [])]
        return images.length > 0 && images.every((i) => i.complete && i.naturalWidth > 0)
      },
      { timeout: 4000 },
    )
    .toBe(true)
/** Loaded, and looked at for a moment. */
const look = async () => {
  await loaded()
  await wait(400)
}
const dialog = () => page.getByRole('alertdialog')
const colleague = (name: string) => ({
  ...decision('rejected', 'Wrong logo'),
  reviewer: { id: 'u9', name },
})

const bar = () => page.getByRole('group', { name: 'Not saved' })
const view = () => stage()!.querySelector<HTMLElement>('[data-viewport]')!
/** What Approve all asks. */
const question = async (): Promise<string | undefined> => {
  await key('{Shift>}A{/Shift}')
  await expect.element(dialog()).toBeVisible()
  return /looked at (\d+)/.exec(dialog().element().textContent ?? '')?.[1]
}

/** A build whose first approval wasn't saved; the server answers again. */
const fail = async (diffs: Build.DiffItem[]) => {
  const opened = await open(diffs, {
    setup: (state) => {
      state.reviewError = 'Down'
    },
  })
  await look()
  await key('a')
  await expect.element(bar().getByText('Not saved: Approved a')).toBeVisible()
  opened.api.reviewError = null
  return opened
}

/** A page of 1280 by 9000 that changed in these places. */
const long = (name: string, areas: [number, number, number, number][]) =>
  changed(
    name,
    {},
    {
      head: { ...image(`pic-head-${name}`, 1280, 9000), thumbnail: null, metadata: {} },
      base: { ...image(`pic-base-${name}`, 1280, 9000), thumbnail: null },
      diff: image(`pic-diff-${name}`, 1280, 9000),
      changedAreas: areas,
    },
  )
/** Whether this height of the page, as a share, is on screen. */
const showsAt = (share: number) => {
  const el = view()
  const at = share * el.scrollHeight - el.scrollTop
  return at > 0 && at < el.clientHeight
}
const same = () => [shot('a', 'unchanged'), shot('b', 'unchanged')]
const approveBuild = () => page.getByRole('button', { name: /^Approve build/ })

afterEach(() => {
  run += 1
  vi.restoreAllMocks()
})

describe('approving one', () => {
  it('leaves the pointer on the rail, which the next test must not notice', async () => {
    await open([changed('a')])
    await page.getByRole('button', { name: 'Search', exact: true }).hover()
    await expect.element(page.getByLabelText('Search drawer')).toBeVisible()
  })

  it('waits for the image, by key, button and menu, and keeps no key press', async () => {
    const { api } = await open([changed('a', { head: 'slow' }), changed('b')])
    await key('aaa')
    await says('This screenshot is still loading')
    await expect.element(approve()).toHaveAttribute('aria-disabled', 'true')
    approve()
      .element()
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await page.getByRole('link', { name: /^a, Changed/ }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Approve' }).click()
    await loaded()
    // It only just came into sight: too early, and no reason to talk about changes out of view.
    stage()!.focus()
    await key('a')
    await wait(100)
    expect(api.reviews).toEqual([])
    expect(page.getByText(/out of view/).elements()).toHaveLength(0)
    expect(shown()).toBe('a')
    await expect.element(approve()).not.toHaveAttribute('aria-disabled')
    await look()
    stage()!.focus()
    await key('a')
    await expect.poll(() => sent(api)).toEqual([{ snapshotNames: ['a'], decision: 'approved' }])
  })

  it('waits for the baseline too, and can reject meanwhile', async () => {
    const { api } = await open([changed('a', { base: 'slow' }), changed('b')])
    await key('a')
    await says(/still loading/)
    await key('r')
    await key('No{Meta>}{Enter}{/Meta}')
    await expect.poll(() => sent(api).map((d) => d.decision)).toEqual(['rejected'])
  })

  it('asks by name when the image is lost, and can load it again', async () => {
    const { api } = await open([changed('a', { head: 'once' }), changed('b', { head: 'broken' })])
    await says("Couldn't load this build's image.")
    await key('a')
    await expect.element(dialog().getByText('Approve a without seeing it?')).toBeVisible()
    await dialog().getByRole('button', { name: 'Cancel' }).click()
    expect(api.reviews).toEqual([])
    await page.getByRole('button', { name: 'Load again' }).click()
    await look()
    stage()!.focus()
    await key('a')
    await expect.poll(() => sent(api)).toHaveLength(1)
    await expect.poll(shown).toBe('b')
    await says("Couldn't load this build's image.")
    // A press right after it came would still be meant for the one before.
    await wait(LOOK_MS + 50)
    await key('a')
    await dialog().getByRole('button', { name: 'Approve anyway' }).click()
    await expect.poll(() => sent(api).at(-1)?.snapshotNames).toEqual(['b'])
  })

  it('needs the baseline of a removed screenshot', async () => {
    const { api } = await open([
      changed('gone', { base: 'slow' }, { status: 'removed', head: null, diff: null }),
    ])
    await key('a')
    await says('This screenshot is still loading')
    expect(api.reviews).toEqual([])
    await look()
    await key('a')
    await expect.poll(() => sent(api)).toHaveLength(1)
  })

  it('does nothing while only the baseline shows', async () => {
    const { api } = await open([changed('a'), changed('b')])
    await look()
    await page.getByRole('button', { name: 'Flip to the baseline' }).click()
    await key('a')
    await says(/You are looking at the baseline/)
    expect(api.reviews).toEqual([])
  })

  it('opens another screenshot instead of approving it from its menu unseen', async () => {
    const { api } = await open([changed('a'), changed('b')])
    await look()
    await page.getByRole('link', { name: /^b, Changed/ }).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Approve' }).click()
    await expect.poll(shown).toBe('b')
    expect(api.reviews).toEqual([])
  })
})

describe('what counts as seen', () => {
  it('is not one that only flew by', async () => {
    await open([changed('a'), changed('b'), changed('c')])
    await look()
    await key('j')
    await loaded()
    await key('j')
    await look()
    expect(await question()).toBe('1')
  })

  it('is not one met with Flip left on: the next screenshot shows this build', async () => {
    await open([changed('a'), changed('b')])
    await look()
    await page.getByRole('button', { name: 'Flip to the baseline' }).click()
    await key('j')
    await expect.poll(shown).toBe('b')
    expect(stage()!.querySelector('[data-on]')).toBeNull()
  })

  it('is not one whose baseline was held over it, or never came', async () => {
    await open([changed('a'), changed('b', { base: 'broken' }), changed('c', { base: 'slow' })], {
      settle: false,
    })
    await key('{ >}')
    await look()
    await key('{/ }')
    await key('j')
    await expect.poll(shown).toBe('b')
    await wait(400)
    await key('j')
    await expect.poll(shown).toBe('c')
    await wait(400)
    expect(await question()).toBe('3')
  })

  it('is not one behind a drawer', async () => {
    const { api } = await open([changed('a'), changed('b')], {
      viewport: [390, 844],
      url: `${ROOT}?sidebar=comments`,
    })
    await look()
    stage()!.focus()
    await key('a')
    await says('Close the drawer to see the screenshot first')
    expect(api.reviews).toEqual([])
    expect(await question()).toBe('2')
  })
})

describe('trying a decision again', () => {
  it('is over once the person has decided that screenshot again', async () => {
    const { api } = await open([changed('a'), changed('b')])
    const first = api.holdPost('/snapshots/review', 'once')
    await look()
    await key('a')
    await expect.poll(shown).toBe('b')
    api.reviewError = 'Down'
    await key('k')
    await expect.poll(shown).toBe('a')
    await look()
    await key('r')
    await key('No{Meta>}{Enter}{/Meta}')
    first.refuse()
    // Both were refused: only the newer one is offered again.
    await expect.element(bar().getByText('Not saved: Rejected a')).toBeVisible()
    expect(
      bar()
        .getByText(/Approved a/)
        .elements(),
    ).toHaveLength(0)
    api.reviewError = null
    await bar().getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => sent(api).map((d) => d.decision)).toEqual(['rejected'])
    await wait(200)
    expect(bar().elements()).toHaveLength(0)
  })

  it('offers nothing when the newer decision was saved', async () => {
    const { api } = await open([changed('a'), changed('b')])
    const first = api.holdPost('/snapshots/review', 'once')
    await look()
    await key('a')
    await expect.poll(shown).toBe('b')
    await key('k')
    await expect.poll(shown).toBe('a')
    await look()
    await key('r')
    await key('No{Meta>}{Enter}{/Meta}')
    first.refuse()
    await expect.poll(() => sent(api).map((d) => d.decision)).toEqual(['rejected'])
    await wait(200)
    expect(bar().elements()).toHaveLength(0)
  })

  it('saves nothing over what somebody decided since, and says who', async () => {
    const { api } = await fail([changed('a'), changed('b')])
    api.build = {
      ...api.build,
      diffs: api.build.diffs.map((d) =>
        d.name === 'a' ? Object.assign({}, d, { review: colleague('Grace Hopper') }) : d,
      ),
    }
    // The page hasn't heard of it: trying again asks first.
    await bar().getByRole('button', { name: 'Try again' }).click()
    const since = page.getByRole('group', { name: 'Changed since: a' })
    await expect.element(since.getByText('a was rejected by Grace Hopper')).toBeVisible()
    expect(api.reviews).toEqual([])
    await since.getByRole('button', { name: 'Look again' }).click()
    await expect.poll(shown).toBe('a')
    await expect.poll(() => since.elements()).toHaveLength(0)
    await look()
    await key('a')
    await expect.poll(() => sent(api)).toHaveLength(1)
  })

  it('saves nothing for another comparison than the one that was decided', async () => {
    const { api } = await fail([changed('a'), changed('b')])
    api.build = {
      ...api.build,
      diffs: api.build.diffs.map((d) =>
        d.name === 'a' ? Object.assign({}, d, { id: 'again', base: image('pic-base-new') }) : d,
      ),
    }
    await bar().getByRole('button', { name: 'Try again' }).click()
    await expect.element(page.getByText('a was compared again')).toBeVisible()
    expect(api.reviews).toEqual([])
  })

  it('is still offered after leaving the build and coming back', async () => {
    const { api, router } = await fail([changed('a'), changed('b')])
    await router.navigate({ href: '/inbox' })
    await expect.poll(stage).toBeNull()
    await router.navigate({ href: ROOT })
    await bar().getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => sent(api)).toEqual([{ snapshotNames: ['a'], decision: 'approved' }])
  })
})

describe('whose decision it is', () => {
  it("rejects the form's screenshot when another is on screen", async () => {
    const { api } = await open([changed('a'), changed('b')])
    await look()
    await key('r')
    await key('Wrong')
    document.querySelector<HTMLElement>('[data-strip] [title="b"]')!.click()
    await expect.poll(shown).toBe('b')
    await page.getByRole('button', { name: /^Reject screenshot/ }).click()
    await expect
      .poll(() => sent(api))
      .toEqual([{ snapshotNames: ['a'], decision: 'rejected', reason: 'Wrong' }])
  })

  it('keeps a typed reason when the form is closed', async () => {
    await open([changed('a'), changed('b')])
    await look()
    await key('r')
    await key('Half a reason{Escape}')
    await expect.poll(() => document.activeElement).toBe(stage())
    await key('r')
    await expect.element(page.getByRole('textbox')).toHaveValue('Half a reason')
  })

  it('refuses R on a screenshot somebody took away', async () => {
    const { api, queryClient } = await open([changed('a'), changed('b')])
    await look()
    api.build = { ...api.build, diffs: api.build.diffs.filter((d) => d.name !== 'a') }
    await queryClient.invalidateQueries()
    await expect.poll(shown).not.toBe('a')
    await key('r')
    await says(/no longer in this build/)
    expect(page.getByRole('dialog', { name: /^Why are you/ }).elements()).toHaveLength(0)
  })

  it('does not pull the person back to a build they left when they undo', async () => {
    const { router, api } = await open([changed('a'), changed('b')])
    await look()
    await key('a')
    await expect.poll(shown).toBe('b')
    await router.navigate({ href: '/inbox' })
    await expect.poll(stage).toBeNull()
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(() => api.undos).toHaveLength(1)
    await wait(200)
    expect(router.state.location.pathname).toBe('/inbox')
    expect(router.state.location.search).not.toHaveProperty('shot')
  })
})

describe('the focus and the picture', () => {
  it('goes to the stage after Undo, and after the questions and lists that lie over it', async () => {
    await open([changed('a'), changed('b')])
    await look()
    await key('a')
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(shown).toBe('a')
    await expect.poll(() => document.activeElement).toBe(stage())
    await key('{Shift>}?{/Shift}')
    await expect.element(page.getByRole('dialog', { name: /shortcuts/i })).toBeVisible()
    await key('{Escape}')
    await expect.poll(() => document.activeElement).toBe(stage())
    await key('{Shift>}A{/Shift}')
    await expect.element(dialog()).toBeVisible()
    await key('{Escape}')
    await expect.poll(() => document.activeElement).toBe(stage())
  })

  it('opens a long page at a width to read, scrolling, and takes the size of one without', async () => {
    await open([
      changed(
        'a',
        {},
        {
          head: { ...image('pic-head-a', 1280, 12_400), thumbnail: null, metadata: {} },
          base: { ...image('pic-base-a', 1280, 12_400), thumbnail: null },
        },
      ),
      shot('b', 'added', {
        head: {
          ...image('pic-head-b'),
          width: null,
          height: null,
          thumbnail: null,
          metadata: {},
        },
        base: null,
        diff: null,
      }),
    ])
    await expect.poll(() => view().clientWidth).toBeGreaterThan(500)
    expect(view().scrollHeight).toBeGreaterThan(view().clientHeight * 3)
    await look()
    await key('j')
    await expect.poll(shown).toBe('b')
    // 400 by 300, as it really is.
    await expect.poll(() => view().getBoundingClientRect().height).toBeCloseTo(306, -1)
    await expect.poll(() => view().getBoundingClientRect().width).toBeCloseTo(408, -1)
  })
})

/** A change near the foot of a long screenshot. */
const LOW: [number, number, number, number] = [0.1, 0.985, 0.2, 0.01]

describe('the names in the strip', () => {
  it('show the ends that tell them apart', async () => {
    await open([changed('buttons/button-01-light'), changed('buttons/button-01-dark')])
    for (const end of ['01-light', '-01-dark']) {
      const tail = page.getByText(end, { exact: true }).element()
      const row = tail.closest('a')!.getBoundingClientRect()
      expect(tail.getBoundingClientRect().right).toBeLessThanOrEqual(row.right)
    }
  })
})

describe('a change that is out of view', () => {
  const HIGH: [number, number, number, number] = [0.1, 0.01, 0.2, 0.01]
  it('opens where the first change is, also the next one while zoomed in', async () => {
    await open([long('a', [LOW]), long('b', [[0.1, 0.5, 0.2, 0.01]])])
    expect(showsAt(0.99)).toBe(true)
    await key('z')
    await key('j')
    await expect.poll(shown).toBe('b')
    await expect.poll(() => showsAt(0.505)).toBe(true)
  })

  it('stays at the place when it is compared another way', async () => {
    await open([long('a', [HIGH, LOW])])
    await look()
    await key('nn')
    await expect.poll(() => showsAt(0.99)).toBe(true)
    for (const way of ['2', '3', '1']) {
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await key(way)
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await wait(200)
      expect(showsAt(0.99), `after ${way}`).toBe(true)
    }
    // Also a place that is no change.
    view().scrollTop = view().scrollHeight / 2
    await wait(100)
    await key('2')
    await wait(200)
    expect(showsAt(0.58)).toBe(true)
  })

  it('asks for all of a long new screenshot, not only its top', async () => {
    const tall = shot('a', 'added', {
      head: { ...image('pic-head-a', 1280, 6000), thumbnail: null, metadata: {} },
      base: null,
      diff: null,
    })
    const { api } = await open([tall, changed('b')], { url: `${ROOT}?shot=a` })
    await look()
    await key('k')
    await expect.poll(shown).toBe('b')
    await look()
    await key('{Shift>}A{/Shift}')
    await expect.element(dialog().getByText(/haven't seen every change in 1 of them/)).toBeVisible()
    expect(api.reviews).toEqual([])
  })

  it('goes to a change nobody saw before approving it', async () => {
    const { api } = await open([long('a', [LOW]), changed('b')], { url: `${ROOT}?shot=b` })
    await look()
    await key('k')
    await expect.poll(shown).toBe('a')
    // Scrolled away before it was on screen for a moment.
    view().scrollTop = 0
    await look()
    expect(showsAt(0.99)).toBe(false)
    await key('a')
    await says(/The change was out of view/)
    await expect.poll(() => showsAt(0.99)).toBe(true)
    expect(api.reviews).toEqual([])
    await wait(400)
    await key('a')
    await expect.poll(() => sent(api)).toEqual([{ snapshotNames: ['a'], decision: 'approved' }])
  })

  it('is asked about by Approve all until every change was on screen', async () => {
    const { api } = await open([long('a', [HIGH, LOW]), changed('b')])
    await look()
    await key('j')
    await look()
    await key('{Shift>}A{/Shift}')
    await expect.element(dialog().getByText(/haven't seen every change in 1 of them/)).toBeVisible()
    await dialog().getByRole('button', { name: 'Cancel' }).click()
    await key('k')
    await expect.poll(shown).toBe('a')
    await look()
    view().scrollTop = view().scrollHeight
    await wait(400)
    await key('{Shift>}A{/Shift}')
    await expect.poll(() => sent(api).map((d) => d.snapshotNames)).toEqual([['a', 'b']])
  })

  it('takes a few stops, not one for each of hundreds of changes', async () => {
    const many = Array.from({ length: 400 }, (_, i): [number, number, number, number] => [
      0.05 + (i % 4) * 0.2,
      Math.floor(i / 4) / 100,
      0.1,
      0.004,
    ])
    const { api } = await open([long('a', many), changed('b')])
    let stops = 0
    for (; view().scrollTop + view().clientHeight < view().scrollHeight - 1; stops++) {
      // oxlint-disable-next-line no-await-in-loop -- one stop after the other
      await wait(400)
      view().scrollTop += view().clientHeight * 0.9
    }
    await wait(400)
    expect(stops).toBeLessThan(12)
    await key('j')
    await look()
    await key('{Shift>}A{/Shift}')
    await expect.poll(() => sent(api).map((d) => d.snapshotNames)).toEqual([['a', 'b']])
  })
})

describe('a press that comes too early', () => {
  it('approves one screenshot, not the next one too, and keeps nothing', async () => {
    const { api } = await open(['a', 'b', 'c', 'd'].map((name) => changed(name)))
    // All in the cache: what is next is drawn at once.
    for (const _ of ['b', 'c', 'd']) {
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await key('j')
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      await look()
    }
    await key('kkk')
    await expect.poll(shown).toBe('a')
    await look()
    await key('aaaaa')
    await wait(500)
    expect(sent(api).map((d) => d.snapshotNames)).toEqual([['a']])
    expect(shown()).toBe('b')
    await key('a')
    await expect.poll(() => sent(api)).toHaveLength(2)
  })

  it('says nothing about the next screenshot, which is still loading', async () => {
    const { api } = await open([changed('a'), changed('b', { head: 'slow' })])
    await look()
    await key('a')
    await expect.poll(shown, { interval: 10 }).toBe('b')
    await key('a')
    await wait(100)
    expect(page.getByText(/still loading/).elements()).toHaveLength(0)
    expect(sent(api)).toHaveLength(1)
  })

  it('opens the reject form at once, so the reason typed next is no shortcut', async () => {
    const { api } = await open([changed('a'), changed('b'), changed('c')])
    await look()
    await key('j')
    await key('r')
    await key('header is bad')
    await wait(LOOK_MS + 100)
    expect(api.reviews).toEqual([])
    expect(shown()).toBe('b')
    await key('{Meta>}{Enter}{/Meta}')
    await expect.poll(() => sent(api)).toHaveLength(1)
    expect(sent(api)[0]).toMatchObject({ snapshotNames: ['b'], decision: 'rejected' })
    expect(JSON.stringify(sent(api)[0])).toContain('header is bad')
  })
})

const message = (text: string) => page.getByText(text, { exact: true })
const back = () => page.getByRole('button', { name: 'Undo this decision' })

describe('the message about a decision', () => {
  it('is one at a time, and an earlier decision is taken back on its screenshot', async () => {
    const { api } = await open([changed('a'), changed('b'), changed('c')])
    await look()
    await key('a')
    await expect.poll(shown).toBe('b')
    await look()
    await key('a')
    await expect.poll(shown).toBe('c')
    await expect.element(message('Approved b')).toBeVisible()
    await expect.poll(() => message('Approved a').elements()).toHaveLength(0)
    expect(page.getByRole('button', { name: 'Undo', exact: true }).elements()).toHaveLength(1)
    // c has no decision: nothing to take back.
    expect(back().elements()).toHaveLength(0)
    await key('kk')
    await expect.poll(shown).toBe('a')
    await back().click()
    await expect.poll(() => api.undos).toHaveLength(1)
    await expect.element(message('Undone')).toBeVisible()
    await expect.poll(() => back().elements()).toHaveLength(0)
    expect(document.activeElement).toBe(stage())
  })

  it('of everything at once is taken back as a whole', async () => {
    const { api } = await open([changed('a'), changed('b')])
    await look()
    await question()
    await dialog()
      .getByRole('button', { name: /^Approve/ })
      .click()
    await expect.element(message('Approved 2 screenshots')).toBeVisible()
    await page.getByRole('button', { name: 'Undo all 2' }).click()
    await expect.poll(() => api.undos).toHaveLength(1)
  })

  it('of everything is still taken back for the rest when one is decided the other way', async () => {
    const { api } = await open([changed('a'), changed('b'), changed('c')])
    await look()
    await question()
    await dialog()
      .getByRole('button', { name: /^Approve/ })
      .click()
    await expect.element(message('Approved 3 screenshots')).toBeVisible()
    await key('r')
    await key('No{Meta>}{Enter}{/Meta}')
    await expect.element(message('Rejected a')).toBeVisible()
    await key('j')
    await page.getByRole('button', { name: 'Undo all 2' }).click()
    await expect.poll(() => api.undoOnly).toEqual([['b', 'c']])
  })

  it('offers Undo again when it failed without an answer, but not after a refusal', async () => {
    const { api } = await open([changed('a'), changed('b')])
    await look()
    await key('a')
    await expect.poll(shown).toBe('b')
    await key('k')
    api.undoDown = true
    await back().click()
    await says(/Couldn't undo/)
    api.undoDown = false
    api.undoRefusal = 'Someone changed this review since'
    await back().click()
    await says(/Someone changed this review since/)
    expect(back().elements()).toHaveLength(0)
    expect(api.undos).toHaveLength(2)
  })

  it('offers no Undo on a screenshot that was left out', async () => {
    const { api } = await open([changed('a'), changed('b')])
    await look()
    api.meanwhile = () => {
      api.build = {
        ...api.build,
        diffs: api.build.diffs.map((d) =>
          d.name === 'a'
            ? { ...d, review: { ...colleague('Grace Hopper'), decision: 'approved' as const } }
            : d,
        ),
      }
      api.meanwhile = null
    }
    await question()
    await dialog()
      .getByRole('button', { name: /^Approve/ })
      .click()
    await says(/^Approved b, but not a: it was approved by Grace/)
    await expect.poll(shown).toBe('a')
    expect(back().elements()).toHaveLength(0)
    // It says more than that it was saved, so the next decision's message leaves it there.
    await key('j')
    await back().click()
    await expect.element(message('Undone')).toBeVisible()
  })

  it('never takes the place of a failure, or of one that says what was left out', async () => {
    const { api } = await open([changed('a'), changed('b'), changed('c'), changed('d')])
    api.kept = [3]
    await look()
    await key('a')
    await says(/stays as it is/)
    api.kept = []
    api.reviewError = 'Down'
    await look()
    await key('a')
    await says(/Couldn't review the screenshots/)
    api.reviewError = null
    await look()
    await key('a')
    await expect.element(message('Approved c')).toBeVisible()
    await says(/stays as it is/)
    await says(/Couldn't review the screenshots/)
  })

  it('lies in the row above on a wide window, over nothing', async () => {
    await open([changed('a'), changed('b')])
    await look()
    await key('a')
    await expect.element(message('Approved a')).toBeVisible()
    const box = message('Approved a').element().closest('[data-tone]')!.getBoundingClientRect()
    expect(box.bottom).toBeLessThanOrEqual(stage()!.getBoundingClientRect().top)
    const room = [...document.querySelectorAll('button, a')].filter(
      (el) => !el.closest('[data-tone]') && el.checkVisibility(),
    )
    const under = room.filter((el) => {
      const at = el.getBoundingClientRect()
      const beside = at.right <= box.left || at.left >= box.right
      return !beside && at.bottom > box.top && at.top < box.bottom
    })
    expect(under.map((el) => el.textContent)).toEqual([])
  })
})

const box = () => document.querySelector<HTMLElement>('[role="group"][aria-label^="Region."]')
/** As a person types: each screenshot would have the time to be approved. */
const type = async (text: string) => {
  for (const letter of text) {
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    await key(letter)
    // oxlint-disable-next-line no-await-in-loop -- a person's pace
    await wait(150)
  }
}

/** P, and a click on the image, which takes the focus off the box. */
const place = async () => {
  await key('p')
  await expect.poll(box).not.toBeNull()
  const at = box()!.parentElement!.getBoundingClientRect()
  const from = view().getBoundingClientRect()
  await userEvent.click(view(), {
    // The box lies over what is clicked: it is the image under the pointer that gets it.
    force: true,
    position: {
      x: at.left + at.width * 0.7 - from.left,
      y: at.top + at.height * 0.7 - from.top,
    },
  })
  expect(box()!.contains(document.activeElement)).toBe(false)
}
const stray = async () => {
  await open([changed('a'), changed('b'), changed('c')])
  await look()
  await place()
  await key('x')
}

describe('while a region is placed', () => {
  it('no letter moves on or decides, wherever the focus is', async () => {
    const { api } = await open([changed('a'), changed('b'), changed('c')], {
      url: `${ROOT}?shot=b`,
    })
    await look()
    await place()
    await type('looks bad jar')
    await key('{Shift>}A{/Shift}')
    expect(shown()).toBe('b')
    expect(box()).not.toBeNull()
    expect(dialog().elements()).toHaveLength(0)
    expect(sent(api)).toEqual([])
    await key('{Escape}')
    await expect.poll(box).toBeNull()
  })

  it.each(['Cancel', 'Escape'])('what is typed on after %s decides nothing', async (end) => {
    const { api } = await open([changed('a'), changed('b'), changed('c')], {
      url: `${ROOT}?shot=b`,
    })
    await look()
    await place()
    await type('looks')
    if (end === 'Cancel') await page.getByRole('button', { name: /^Cancel/ }).click()
    else await key('{Escape}')
    await expect.poll(box).toBeNull()
    await type(' a bad jar')
    await wait(300)
    expect(sent(api)).toEqual([])
  })

  it('a stray letter and Escape: the next shortcut somebody means works', async () => {
    await stray()
    await key('{Escape}')
    await expect.poll(box).toBeNull()
    await wait(400)
    await key('j')
    await expect.poll(shown).toBe('b')
  })

  it('a stray letter and Cancel: the keys are back after a second, also while they are pressed', async () => {
    await stray()
    await page.getByRole('button', { name: /^Cancel/ }).click()
    await expect.poll(box).toBeNull()
    await key('j')
    expect(shown()).toBe('a')
    for (let i = 0; i < 3; i += 1) {
      // eslint-disable-next-line no-await-in-loop -- as a person presses them
      await wait(400)
      // eslint-disable-next-line no-await-in-loop
      await key('j')
    }
    await expect.poll(shown).not.toBe('a')
  })

  it('Space on one of its buttons is no typing', async () => {
    await open([changed('a'), changed('b')])
    await look()
    await place()
    page.getByRole('button', { name: 'Larger' }).element().focus()
    await key(' ')
    await key('{Escape}')
    await expect.poll(box).toBeNull()
    await key('j')
    await expect.poll(shown).toBe('b')
  })
})

describe('what lies over the screenshot', () => {
  it.each([
    ['the shortcuts', '{Shift>}?{/Shift}'],
    ['a menu', ''],
  ])('%s: nothing behind it counts as seen', async (_, opens) => {
    const { api } = await open([changed('a', { head: 'slow' })])
    if (opens) await key(opens)
    else await page.getByRole('button', { name: 'More actions', exact: true }).first().click()
    await look()
    await key('{Escape}')
    await expect.poll(() => document.querySelector('[role="dialog"],[role="menu"]')).toBeNull()
    stage()!.focus()
    await key('a')
    await wait(50)
    expect(api.reviews).toEqual([])
  })

  it('a hidden tab: nothing in it counts as seen', async () => {
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const { api } = await open([changed('a'), changed('b')])
    await look()
    state.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(await question()).toBe('2')
    expect(api.reviews).toEqual([])
  })
})

it('approves no newer image than the one that could not be loaded', async () => {
  const { api, queryClient } = await open([changed('a', { head: 'broken' }), changed('b')])
  await says("Couldn't load this build's image.")
  await key('a')
  await expect.element(dialog()).toBeVisible()
  const newer = changed('a', { head: 'broken' })
  api.build = {
    ...api.build,
    diffs: api.build.diffs.map((d) =>
      d.name === 'a' ? Object.assign(newer, { head: { ...newer.head!, sha256: 'pic-newer' } }) : d,
    ),
  }
  await queryClient.invalidateQueries()
  await expect.poll(() => stage()!.querySelector('img[src*="pic-newer"]')).not.toBeNull()
  await dialog().getByRole('button', { name: 'Approve anyway' }).click()
  await says(/Nothing approved: a changed/)
  expect(api.reviews).toEqual([])
})

it('says that the baseline is lost in every view', async () => {
  await open([changed('a', { base: 'broken' })], { url: `${ROOT}?mode=diff` })
  await says("Couldn't load the baseline.")
  await key('3')
  await says("Couldn't load the baseline.")
  await expect.element(page.getByRole('button', { name: 'Load again' })).toBeVisible()
})

describe('a build without changes', () => {
  const openSame = async (over: Partial<Build.Detail['build']>, diffs = same()) => {
    const api = fakeBuildApi(
      detail({ conclusion: 'no_changes', reviewStatus: 'pending', ...over }, { diffs }),
      nextRoutes(),
    )
    const router = createAppRouter({ history: createMemoryHistory({ initialEntries: [ROOT] }) })
    const rendered = await renderPage(null, { router, design: 'next', viewport: [1440, 900] })
    await expect.poll(stage).not.toBeNull()
    return { ...rendered, api }
  }
  it('is approved as a whole, after a question', async () => {
    const { api } = await openSame({})
    await approveBuild().click()
    await expect.element(dialog().getByText('Approve build #7?')).toBeVisible()
    await dialog().getByRole('button', { name: 'Cancel' }).click()
    await expect.poll(() => dialog().elements()).toHaveLength(0)
    expect(api.reviews).toEqual([])
    await key('{Shift>}A{/Shift}')
    await dialog().getByRole('button', { name: 'Approve', exact: true }).click()
    await expect.poll(() => sent(api)).toEqual([{ state: 'approved' }])
    await expect.poll(() => approveBuild().elements()).toHaveLength(0)
  })

  it('is not approved once it has a change', async () => {
    const { api } = await openSame({})
    await approveBuild().click()
    await expect.element(dialog()).toBeVisible()
    api.build = {
      ...api.build,
      build: { ...api.build.build, conclusion: 'changes_detected' },
      diffs: [changed('a')],
    }
    await dialog().getByRole('button', { name: 'Approve', exact: true }).click()
    await says(/Nothing approved: build #7 changed/)
    expect(api.reviews).toEqual([])
  })

  it.each([
    ['approved already', { reviewStatus: 'approved' as const }, same()],
    ['with an unreadable screenshot', {}, [...same(), shot('c', 'failed')]],
  ])('offers nothing for one %s', async (_, over, diffs) => {
    await openSame(over, diffs)
    await wait(200)
    expect(approveBuild().elements()).toHaveLength(0)
  })
})

const replace = (api: FakeApi, name: string, over: Partial<Build.DiffItem>) => {
  api.build = {
    ...api.build,
    diffs: api.build.diffs.map((d) => (d.name === name ? Object.assign({}, d, over) : d)),
  }
}

/** Grace approves `name`, and the page hears of it. */
const graceApproves = async (
  { api, queryClient }: Awaited<ReturnType<typeof open>>,
  name: string,
) => {
  replace(api, name, { review: { ...colleague('Grace Hopper'), decision: 'approved' } })
  await queryClient.invalidateQueries({ queryKey: queryKeys.build('acme', 'web-app', 7) })
}

describe('what changed in the moment of deciding', () => {
  it('leaves the decision somebody just made, and says whose it is', async () => {
    const { api } = await open([changed('a'), changed('b')])
    await look()
    api.meanwhile = () => replace(api, 'a', { review: colleague('Grace Hopper') })
    await key('a')
    await says('Nothing approved: a was rejected by Grace Hopper meanwhile')
    expect(api.seen).toEqual([[{ name: 'a', comparison: 'id-a', decision: null }]])
    expect(api.build.diffs[0]?.review?.decision).toBe('rejected')
    expect(bar().elements()).toHaveLength(0)
  })

  it('approves the rest of them all, and leaves one compared again undecided', async () => {
    const { api } = await open([changed('a'), changed('b'), changed('c')])
    await key('{Shift>}A{/Shift}')
    api.meanwhile = () => replace(api, 'b', { id: 'again' })
    await dialog().getByRole('button', { name: 'Approve all' }).click()
    await says('Approved 2 screenshots, but not b: it was compared again meanwhile')
    expect(api.build.diffs.map((d) => d.review?.decision)).toEqual([
      'approved',
      undefined,
      'approved',
    ])
    // The page has it as waiting again, not as approved.
    api.meanwhile = null
    await key('{Shift>}A{/Shift}')
    await dialog().getByRole('button', { name: 'Approve all' }).click()
    await expect.poll(() => sent(api).at(-1)?.snapshotNames).toEqual(['b'])
  })

  it('trying again leaves it too, when it changes after the page asked', async () => {
    const { api } = await fail([changed('a'), changed('b')])
    api.meanwhile = () => replace(api, 'a', { review: colleague('Grace Hopper') })
    await bar().getByRole('button', { name: 'Try again' }).click()
    await says('Nothing approved: a was rejected by Grace Hopper meanwhile')
    expect(api.build.diffs[0]?.review?.reviewer?.name).toBe('Grace Hopper')
  })

  it('a second thought before the first was saved is no change by somebody else', async () => {
    const { api } = await open([changed('a'), changed('b')])
    const first = api.holdPost('/snapshots/review', 'once')
    await look()
    await key('a')
    await expect.poll(shown).toBe('b')
    await key('k')
    await expect.poll(shown).toBe('a')
    await look()
    await key('r')
    await key('No{Meta>}{Enter}{/Meta}')
    first.release()
    await expect.poll(() => sent(api).map((d) => d.decision)).toEqual(['approved', 'rejected'])
    expect(api.seen[1]).toEqual([{ name: 'a', comparison: 'id-a' }])
    await says('Rejected a')
    expect(api.build.diffs[0]?.review?.decision).toBe('rejected')
  })

  it('a build without changes, compared again, is not approved', async () => {
    const { api } = await open([changed('a')], {
      settle: false,
      setup: (state) => {
        state.build = detail({ conclusion: 'no_changes', title: 'Same' }, { diffs: same() })
      },
    })
    api.meanwhile = () => {
      api.build = { ...api.build, build: { ...api.build.build, completedAt: null } }
    }
    await approveBuild().click()
    await dialog().getByRole('button', { name: 'Approve', exact: true }).click()
    await says('Nothing approved: build #7 was compared again meanwhile')
    expect(api.build.build.reviewStatus).toBe('pending')
  })

  it('the reject form is about the screenshot as it was opened, and keeps the reason', async () => {
    const opened = await open([changed('a'), changed('b')])
    const { api } = opened
    await look()
    await key('r')
    await key('Too wide')
    await graceApproves(opened, 'a')
    await key('{Meta>}{Enter}{/Meta}')
    await says('Nothing rejected: a was approved by Grace Hopper meanwhile')
    expect(api.build.diffs[0]?.review?.decision).toBe('approved')
    await key('k')
    await expect.poll(shown).toBe('a')
    await look()
    await key('r')
    await expect.element(page.getByRole('textbox', { name: /Reason/ })).toHaveValue('Too wide')
  })

  it('Approve all is about the comparisons it asked about', async () => {
    const opened = await open([changed('a'), changed('b')])
    const { api, queryClient } = opened
    await key('{Shift>}A{/Shift}')
    await expect.element(dialog()).toBeVisible()
    replace(api, 'b', { id: 'again' })
    await queryClient.invalidateQueries({ queryKey: queryKeys.build('acme', 'web-app', 7) })
    await dialog().getByRole('button', { name: 'Approve all' }).click()
    await says('Approved a, but not b: it was compared again meanwhile')
  })

  it('Approve anyway is about the comparison it asked about', async () => {
    const { api, queryClient } = await open([changed('a', { head: 'broken' }), changed('b')])
    await says("Couldn't load this build's image.")
    await key('a')
    await expect.element(dialog()).toBeVisible()
    replace(api, 'a', { id: 'again' })
    await queryClient.invalidateQueries({ queryKey: queryKeys.build('acme', 'web-app', 7) })
    await dialog().getByRole('button', { name: 'Approve anyway' }).click()
    await says('Nothing approved: a was compared again meanwhile')
  })

  it('a build without changes is approved as it was when it asked', async () => {
    const { api } = await open([changed('a')], {
      settle: false,
      setup: (state) => {
        state.build = detail({ conclusion: 'no_changes', title: 'Same' }, { diffs: same() })
      },
    })
    await approveBuild().click()
    await expect.element(dialog()).toBeVisible()
    api.build = {
      ...api.build,
      build: { ...api.build.build, completedAt: '2027-01-01T00:00:00.000Z' },
    }
    await dialog().getByRole('button', { name: 'Approve', exact: true }).click()
    await says('Nothing approved: build #7 was compared again meanwhile')
  })
})

/** Chooses a command in ⌘K, and waits for the menu to be gone. */
const pick = async (name: string) => {
  await key('{Meta>}k{/Meta}')
  await page.getByRole('option', { name }).first().click()
  await expect.poll(() => page.getByRole('combobox').elements()).toHaveLength(0)
}

/** Chooses a command once `meanwhile` happened under the open menu. */
const pickAfter = async (name: string, meanwhile: () => Promise<void>) => {
  await key('{Meta>}k{/Meta}')
  await expect.element(page.getByRole('option', { name }).first()).toBeVisible()
  await meanwhile()
  await page.getByRole('option', { name }).first().click()
}

describe('the command menu decides by the rules of the keys', () => {
  it('Reject opens the form for the screenshot on screen', async () => {
    const { api, router } = await open([changed('a'), changed('b')])
    expect(router.state.location.search).not.toHaveProperty('shot')
    await pick('Reject screenshot')
    await expect.element(page.getByRole('textbox', { name: /Reason/ })).toHaveFocus()
    await key('No{Meta>}{Enter}{/Meta}')
    await expect
      .poll(() => sent(api))
      .toEqual([{ snapshotNames: ['a'], decision: 'rejected', reason: 'No' }])
    expect(api.seen).toEqual([[{ name: 'a', comparison: 'id-a', decision: null }]])
  })

  it('Approve takes one that was looked at', async () => {
    const { api } = await open([changed('a'), changed('b')])
    await look()
    await pick('Approve screenshot')
    await expect.poll(() => sent(api)).toEqual([{ snapshotNames: ['a'], decision: 'approved' }])
  })

  it('Approve waits for an image that is still loading', async () => {
    const { api } = await open([changed('a', { head: 'never' }), changed('b')])
    await pick('Approve screenshot')
    await wait(400)
    expect(api.reviews).toEqual([])
    expect(shown()).toBe('a')
  })

  it('Approve asks about an image that is lost', async () => {
    const { api } = await open([changed('a', { head: 'broken' }), changed('b')])
    await says("Couldn't load this build's image.")
    await pick('Approve screenshot')
    await expect.element(dialog().getByText('Approve a without seeing it?')).toBeVisible()
    expect(api.reviews).toEqual([])
  })

  it('Approve goes to a change that was out of view first', async () => {
    const { api } = await open([long('a', [LOW]), changed('b')], { url: `${ROOT}?shot=b` })
    await look()
    await key('k')
    await expect.poll(shown).toBe('a')
    // Scrolled away before it was on screen for a moment.
    view().scrollTop = 0
    await look()
    expect(showsAt(0.99)).toBe(false)
    await pick('Approve screenshot')
    await says(/The change was out of view/)
    await expect.poll(() => showsAt(0.99)).toBe(true)
    expect(api.reviews).toEqual([])
  })

  it('Approve all asks about the ones nobody looked at', async () => {
    const { api } = await open([changed('a'), changed('b')])
    await look()
    await pick('Approve all')
    await expect.element(dialog().getByText(/You haven't looked at 1 of them yet/)).toBeVisible()
    expect(api.reviews).toEqual([])
    await dialog().getByRole('button', { name: 'Approve all' }).click()
    await expect.poll(() => sent(api).map((d) => d.snapshotNames)).toEqual([['a', 'b']])
  })

  it('says so when a colleague approved it while the menu was open', async () => {
    const opened = await open([changed('a'), changed('b')])
    await look()
    await pickAfter('Approve screenshot', () => graceApproves(opened, 'a'))
    await says('Nothing approved: a is already approved')
    expect(opened.api.reviews).toEqual([])
  })

  it('says so when Approve all has nothing left to approve', async () => {
    const review = colleague('Grace Hopper')
    const { api } = await open([changed('a', {}, { review }), changed('b', {}, { review })])
    await look()
    await pick('Approve all')
    await says('Nothing approved: build #7 has no changes left to decide on')
    expect(api.reviews).toEqual([])
  })

  it.each([
    ['Approve screenshot', 'approve'],
    ['Reject screenshot', 'reject'],
  ])('%s does nothing from the Activity tab, and says why', async (name, verb) => {
    const { api } = await open([changed('a'), changed('b')])
    await look()
    await page.getByRole('link', { name: /^Activity/ }).click()
    await pick(name)
    await says(`Open Screenshots first, then ${verb} a`)
    await page.getByRole('link', { name: /^Screenshots/ }).click()
    await expect.poll(stage).not.toBeNull()
    expect(page.getByRole('textbox', { name: /Reason/ }).elements()).toHaveLength(0)
    expect(api.reviews).toEqual([])
  })
})
