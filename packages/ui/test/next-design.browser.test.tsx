// The faces of both designs, declared as the dashboard does: a browser fetches one only when a page uses it.
// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/anybody/standard.css'
// oxlint-disable-next-line import/no-unassigned-import
import '@fontsource-variable/libre-franklin'
import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'

import {
  activeDesign,
  Badge,
  Breadcrumbs,
  Button,
  CirciTheme,
  createToastManager,
  DESIGN_ATTRIBUTE,
  Dialog,
  IconButton,
  Kbd,
  Menu,
  Select,
  STATUS_LABEL,
  StatusChip,
  StatusIcon,
  TabList,
  TextField,
  ToastProvider,
  ToastViewport,
  Tooltip,
  useDesign,
} from '#src/index.ts'

import { emulateForcedColors } from './support/motion.ts'

const html = document.documentElement
const styleOf = (el: Element) => getComputedStyle(el)
const Design = () => <output>{useDesign()}</output>

/** The next design's fonts the page has asked for. */
const loaded = () =>
  [...document.fonts]
    .filter((face) => /Franklin|Anybody/.test(face.family) && face.status !== 'unloaded')
    .map((face) => face.family.replaceAll('"', ''))
const tab = (name: string) => page.getByRole('tab', { name }).element()

const ITEMS = [
  { value: 'owner', label: 'Owner' },
  { value: 'member', label: 'Member' },
]
const TABS = [
  { value: 'a', label: 'Details' },
  { value: 'b', label: 'Activity' },
]

const Controls = () => (
  <>
    <Button variant="primary">
      Approve<Kbd>A</Kbd>
    </Button>
    <Button>Reject</Button>
    <Button variant="ghost">Request review</Button>
    <IconButton label="More">
      <svg />
    </IconButton>
    <TextField label="Slug" />
    <TextField label="Email" size="lg" />
    <Select label="Role" items={ITEMS} defaultValue="member" />
    <TabList label="Sides" tabs={TABS} value="a" onChange={() => {}}>
      Panel
    </TabList>
    <Menu trigger={<Button>Actions</Button>} items={[{ label: 'Copy link' }, { label: 'Open' }]} />
  </>
)

/** `#rrggbb` as a computed color reads. */
const rgb = (hex: string) =>
  `rgb(${[1, 3, 5].map((i) => Number.parseInt(hex.trim().slice(i, i + 2), 16)).join(', ')})`

const show = (children: React.ReactNode, design?: 'next') =>
  render(
    <CirciTheme mode="light" {...(design ? { design } : {})}>
      {children}
    </CirciTheme>,
  )

/** The drawn shapes of three states that the two designs draw differently. */
const shapes = () =>
  (['failed', 'rejected', 'added'] as const).map(
    (status) => page.getByRole('img', { name: STATUS_LABEL[status] }).element().innerHTML,
  )

/** A theme in the next design with `inner` inside it. */
const nested = (inner: React.ReactNode) => (
  <CirciTheme mode="light" design="next">
    <Design />
    {inner}
  </CirciTheme>
)

/** Two themes side by side, each there or not. */
const both = (first: boolean, second: boolean) => (
  <>
    {first && (
      <CirciTheme key="a" mode="light" design="next">
        a
      </CirciTheme>
    )}
    {second && (
      <CirciTheme key="b" mode="light" design="current">
        b
      </CirciTheme>
    )}
  </>
)

describe('the switch', () => {
  // First: a font stays loaded for the rest of the file.
  it('leaves its fonts alone while it is off, and loads them when it is on', async () => {
    const off = await show(<Controls />)
    await document.fonts.ready
    expect(loaded()).toEqual([])
    await off.unmount()
    await show(<Controls />, 'next')
    await expect.poll(loaded).toContain('Libre Franklin Variable')
  })

  it('is off unless something turns it on', async () => {
    await show(<Design />)
    await expect.element(page.getByText('current')).toBeVisible()
    expect(html.hasAttribute(DESIGN_ATTRIBUTE)).toBe(false)
  })

  it('follows what the page set before the app started', async () => {
    html.setAttribute(DESIGN_ATTRIBUTE, 'next')
    const view = await show(<Design />)
    await expect.element(page.getByText('next')).toBeVisible()
    await view.unmount()
    expect(html.getAttribute(DESIGN_ATTRIBUTE)).toBe('next')
    html.removeAttribute(DESIGN_ATTRIBUTE)
  })

  it('is the same for a theme inside another', async () => {
    await show(
      <CirciTheme mode="light">
        <Design />
      </CirciTheme>,
      'next',
    )
    await expect.element(page.getByText('next')).toBeVisible()
    expect(activeDesign()).toBe('next')
  })

  it('stays on the page when a theme inside another goes', async () => {
    const view = await render(nested(<CirciTheme mode="light">inner</CirciTheme>))
    expect(activeDesign()).toBe('next')
    await view.rerender(nested(null))
    expect(activeDesign()).toBe('next')

    await view.rerender(
      nested(
        <CirciTheme mode="light" design="current">
          inner
        </CirciTheme>,
      ),
    )
    expect(activeDesign()).toBe('current')
    await view.rerender(nested(null))
    expect(activeDesign()).toBe('next')
    await view.unmount()
    expect(html.getAttribute(DESIGN_ATTRIBUTE)).toBeNull()
  })

  it('leaves the page as it was, whichever of two themes goes first', async () => {
    const view = await render(both(true, false))
    await view.rerender(both(true, true))
    expect(activeDesign()).toBe('current')
    await view.rerender(both(false, true))
    expect(activeDesign()).toBe('current')
    await view.rerender(both(false, false))
    expect(html.getAttribute(DESIGN_ATTRIBUTE)).toBeNull()
  })

  it('goes with the theme that pinned it', async () => {
    const view = await show(<Design />, 'next')
    expect(html.getAttribute(DESIGN_ATTRIBUTE)).toBe('next')
    await view.unmount()
    expect(html.hasAttribute(DESIGN_ATTRIBUTE)).toBe(false)
  })
})

describe('with the switch on', () => {
  it('squares every corner, and keeps a shortcut in the color of its button', async () => {
    await show(<Controls />, 'next')
    const drawn = [...document.querySelectorAll('button, input, kbd')].filter(
      (el) => styleOf(el).opacity !== '0',
    )
    for (const el of drawn) expect(styleOf(el).borderRadius, `on ${el.outerHTML}`).toBe('0px')
    // The pointer that another file's test left over the page must not hover the button.
    await userEvent.hover(document.documentElement, { position: { x: 1, y: 1 } })
    const approve = page.getByRole('button', { name: /Approve/ }).element()
    const key = approve.querySelector('kbd')!
    expect(styleOf(key).color).toBe(styleOf(approve).color)
    expect(styleOf(key).borderColor).toBe(styleOf(approve).color)
    await expect.poll(() => styleOf(approve).backgroundColor).toBe('rgb(18, 18, 20)')
  })

  it('draws a 2px ink ring on whatever the keyboard reaches', async () => {
    await show(<Controls />, 'next')
    const seen = new Set<Element>()
    for (let i = 0; i < 9; i++) {
      // oxlint-disable-next-line no-await-in-loop -- one Tab at a time
      await userEvent.tab()
      const el = document.activeElement!
      seen.add(el)
      const { outlineStyle, outlineWidth, outlineColor } = styleOf(el)
      expect([outlineStyle, outlineWidth, outlineColor], `on ${el.outerHTML}`).toEqual([
        'solid',
        '2px',
        'rgb(18, 18, 20)',
      ])
    }
    expect(seen.size).toBe(9)
  })

  it('keeps a tab list wider than its box inside it, and scrolls it to the tab in focus', async () => {
    const tabs = ['Details', 'Activity', 'Comments', 'Baselines'].map((label) => ({
      value: label,
      label,
    }))
    await show(
      <>
        {(['md', 'sm'] as const).map((size) => (
          <div key={size} style={{ width: 240 }} data-testid={size}>
            <TabList label={size} size={size} tabs={tabs} value="Details" onChange={() => {}}>
              Panel
            </TabList>
          </div>
        ))}
      </>,
      'next',
    )
    for (const size of ['md', 'sm']) {
      const box = page.getByTestId(size).element()
      expect(box.scrollWidth, `size ${size}`).toBe(240)
      const list = page.getByRole('tablist', { name: size }).element()
      expect(list.scrollWidth, `size ${size}`).toBeGreaterThan(list.clientWidth)
      const last = [...list.querySelectorAll<HTMLElement>('[role=tab]')].at(-1)!
      last.focus()
      expect(last.getBoundingClientRect().right, `size ${size}`).toBeLessThanOrEqual(
        Math.ceil(list.getBoundingClientRect().right),
      )
    }
  })

  it('starts with the selected tab in view, and follows it, without moving the page or the focus', async () => {
    const tabs = ['Details', 'Activity', 'Comments', 'Baselines'].map((label) => ({
      value: label,
      label,
    }))
    const at = (value: string) => (
      <CirciTheme mode="light" design="next">
        <button>Before</button>
        <div style={{ height: 3000 }} />
        <div style={{ width: 240 }}>
          <TabList label="Sides" tabs={tabs} value={value} onChange={() => {}}>
            Panel
          </TabList>
        </div>
      </CirciTheme>
    )
    const view = await render(at('Baselines'))
    const list = page.getByRole('tablist', { name: 'Sides' }).element()
    const inView = (name: string) => {
      const box = list.getBoundingClientRect()
      const own = page.getByRole('tab', { name }).element().getBoundingClientRect()
      return own.left >= box.left - 1 && own.right <= box.right + 1
    }
    expect(list.scrollLeft).toBeGreaterThan(0)
    expect(inView('Baselines')).toBe(true)
    const before = page.getByRole('button', { name: 'Before' }).element()
    before.focus({ preventScroll: true })
    await view.rerender(at('Details'))
    expect(inView('Details')).toBe(true)
    await view.rerender(at('Comments'))
    expect(inView('Comments')).toBe(true)
    expect(window.scrollY).toBe(0)
    expect(document.activeElement).toBe(before)
  })

  it("gives a state's word its glyph's color", async () => {
    const states = ['added', 'removed', 'flaky', 'neutral'] as const
    await show(
      states.map((status) => <StatusChip key={status} status={status} />),
      'next',
    )
    const text = styleOf(html)
    const colors = states.map(
      (status) => styleOf(page.getByText(STATUS_LABEL[status]).element()).color,
    )
    const expected = ['state-added', 'state-removed', 'state-flaky', 'text-tertiary'].map((name) =>
      rgb(text.getPropertyValue(`--circi-${name}`)),
    )
    expect(colors).toEqual(expected)
  })

  it("shows an error toast with the design's octagon in the toast's own color", async () => {
    const manager = createToastManager()
    await show(
      <ToastProvider manager={manager}>
        <ToastViewport />
      </ToastProvider>,
      'next',
    )
    manager.add({ title: "Couldn't save", data: { tone: 'error' } })
    const toast = page.getByRole('dialog', { name: "Couldn't save" })
    await expect.element(toast).toBeVisible()
    const icon = toast.element().querySelector('svg')!
    expect(icon.innerHTML).toContain('M4.4.7h5.2')
    expect(icon.getAttribute('aria-hidden')).toBe('true')
    expect(styleOf(icon).color).toBe(styleOf(toast.element()).color)
    expect(styleOf(icon.querySelectorAll('path')[1]!).stroke).toBe(
      styleOf(toast.element()).backgroundColor,
    )
  })

  it("draws the design's status shapes under the same names, and today's with the switch off", async () => {
    const icons = (
      <>
        <StatusIcon status="failed" />
        <StatusIcon status="rejected" />
        <StatusIcon status="added" />
      </>
    )
    const off = await show(icons)
    const today = shapes()
    for (const shape of today) expect(shape).toContain('<circle')
    await off.unmount()
    await show(icons, 'next')
    const [failed, rejected, added] = shapes()
    expect(failed).toContain('M4.4.7h5.2')
    expect(rejected).toContain('M9.1 4.9')
    expect(added).not.toContain('<circle')
  })

  it("has no shadow of today's under a tooltip, and a toast 76px from the bottom", async () => {
    const manager = createToastManager()
    await show(
      <ToastProvider manager={manager}>
        <Tooltip content="More actions" defaultOpen>
          <button>More</button>
        </Tooltip>
        <ToastViewport />
      </ToastProvider>,
      'next',
    )
    await expect.element(page.getByRole('tooltip')).toBeVisible()
    expect(styleOf(page.getByRole('tooltip').element()).boxShadow).toBe('none')
    manager.add({ title: 'Saved', data: { tone: 'success' } })
    const toast = page.getByRole('dialog', { name: 'Saved' })
    await expect.element(toast).toBeVisible()
    await expect
      .poll(() => window.innerHeight - toast.element().getBoundingClientRect().bottom)
      .toBe(76)
  })

  it('has no transition with reduced motion', async () => {
    await show(<Controls />, 'next')
    await page.getByRole('button', { name: 'Actions' }).click()
    await expect.element(page.getByRole('menu')).toBeVisible()
    for (const el of document.querySelectorAll('button, [role=tab], [role=menu]'))
      expect(
        styleOf(el)
          .transitionDuration.split(', ')
          .every((d) => d === '0s'),
        `on ${el.outerHTML}`,
      ).toBe(true)
  })

  it('marks by more than a fill what is chosen or highlighted in forced colors', async () => {
    await emulateForcedColors()
    await show(<Controls />, 'next')
    expect(matchMedia('(forced-colors: active)').matches).toBe(true)
    expect(styleOf(tab('Details')).outlineStyle).toBe('solid')
    expect(styleOf(tab('Activity')).outlineStyle).toBe('none')
    page.getByRole('button', { name: 'Actions' }).element().focus()
    await userEvent.keyboard('{Enter}')
    const item = page.getByRole('menuitem', { name: 'Copy link' })
    await expect.element(item).toHaveAttribute('data-highlighted')
    expect(styleOf(item.element()).outlineStyle).toBe('solid')
  })

  it('gives a dialog a border, and a state badge its word in the state color without a fill', async () => {
    await show(
      <Dialog open title="Invite">
        <Badge tone="state" state="failed" shape="tag">
          Failed
        </Badge>
      </Dialog>,
      'next',
    )
    const dialog = page.getByRole('dialog', { name: 'Invite' }).element()
    expect(styleOf(dialog).borderWidth).toBe('1px')
    const badge = styleOf(page.getByText('Failed').element())
    expect([badge.color, badge.backgroundColor]).toEqual(['rgb(196, 49, 11)', 'rgba(0, 0, 0, 0)'])
  })
})

const trail = () => page.getByRole('navigation', { name: 'Breadcrumb' }).element()

describe('the next design: navigation', () => {
  it('writes breadcrumbs as a path, only under the switch', async () => {
    const items = [{ label: 'Web app', href: '#' }, { label: 'Builds' }]
    const { rerender } = await render(
      <CirciTheme>
        <Breadcrumbs items={items} />
      </CirciTheme>,
    )
    expect(trail().textContent).toBe('Web appBuilds')
    await rerender(
      <CirciTheme design="next">
        <Breadcrumbs items={items} />
      </CirciTheme>,
    )
    expect(trail().textContent).toBe('Web app/Builds')
  })

  it('opens a menu beside its button when asked to', async () => {
    await page.viewport(800, 600)
    await render(
      <CirciTheme design="next">
        <Menu
          side="right"
          trigger={<button type="button">Open</button>}
          items={[{ label: 'One', onSelect: () => {} }]}
        />
      </CirciTheme>,
    )
    const button = page.getByRole('button', { name: 'Open' })
    await button.click()
    const menu = page.getByRole('menu')
    await expect.element(menu).toBeVisible()
    expect(menu.element().getBoundingClientRect().left).toBeGreaterThanOrEqual(
      button.element().getBoundingClientRect().right,
    )
  })
})
