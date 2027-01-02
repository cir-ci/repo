import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-react'
import { page, userEvent } from 'vitest/browser'

import { CirciTheme, Footprint, PaneDrawer, PaneFrame, PanelHeader, PaneTabs } from '#src/index.ts'

function Example({ focusOnOpen = true }: { focusOnOpen?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <CirciTheme design="next">
      <div style={{ display: 'flex', height: 500 }}>
        <PaneFrame>
          <PanelHeader>Title</PanelHeader>
          <PaneTabs>
            <button type="button">Builds</button>
          </PaneTabs>
          <button type="button" onClick={() => setOpen(!open)}>
            Activity
          </button>
          <div style={{ flex: 'none', height: 2000 }}>Long</div>
          <PaneDrawer
            open={open}
            onClose={() => setOpen(false)}
            title="What happened"
            focusOnOpen={focusOnOpen}
            footer={<button type="button">Send</button>}
          >
            Uploaded
          </PaneDrawer>
        </PaneFrame>
      </div>
    </CirciTheme>
  )
}

const drawer = () => page.getByRole('complementary', { name: 'What happened' })
const opener = () => page.getByRole('button', { name: 'Activity' })

const width = () => page.getByRole('main').element().getBoundingClientRect().width

describe('PaneFrame', () => {
  it("keeps a drawer's footer at its bottom", async () => {
    await page.viewport(1300, 700)
    await render(<Example />)
    await opener().click()
    const foot = drawer().getByRole('button', { name: 'Send' }).element()
    const box = drawer().element().getBoundingClientRect()
    expect(box.bottom - foot.getBoundingClientRect().bottom).toBeLessThan(12)
  })

  it('shows a switch in place of its heading, which still names it', async () => {
    await page.viewport(1300, 700)
    await render(
      <CirciTheme>
        <PaneFrame>
          <PaneDrawer
            open
            title="Details"
            tabs={<button type="button">Comments</button>}
            onClose={() => {}}
          >
            Facts
          </PaneDrawer>
        </PaneFrame>
      </CirciTheme>,
    )
    const named = page.getByRole('complementary', { name: 'Details' })
    await expect.element(named.getByRole('button', { name: 'Comments' })).toBeVisible()
    expect(named.getByRole('heading', { name: 'Details' }).element().clientWidth).toBeLessThan(2)
  })

  it('keeps the header and the tabs in place while the page scrolls', async () => {
    await page.viewport(1300, 700)
    await render(<Example />)
    const tab = page.getByRole('button', { name: 'Builds' })
    await expect.element(tab).toBeVisible()
    const before = tab.element().getBoundingClientRect().top
    const main = page.getByRole('main').element()
    main.scrollTop = 400
    expect(main.scrollTop).toBe(400)
    expect(tab.element().getBoundingClientRect().top).toBe(before)
    expect(main.contains(tab.element())).toBe(false)
  })

  it('gives the drawer room from the page when wide, and lays it over when not', async () => {
    await page.viewport(1300, 700)
    await render(<Example />)
    await expect.element(opener()).toBeVisible()
    const whole = width()
    await opener().click()
    await expect.element(drawer()).toBeVisible()
    expect(whole - width()).toBe(340)
    await page.viewport(900, 700)
    await expect.poll(width).toBeGreaterThan(850)
  })

  it('moves focus to the title, and back when Escape or Close closes it', async () => {
    await page.viewport(1300, 700)
    await render(<Example />)
    await opener().click()
    await expect.element(page.getByRole('heading', { name: 'What happened' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect.element(drawer()).not.toBeInTheDocument()
    await expect.element(opener()).toHaveFocus()
    await opener().click()
    await drawer().getByRole('button', { name: 'Close' }).click()
    await expect.element(opener()).toHaveFocus()
  })

  it('leaves focus where it is for a drawer that follows a list', async () => {
    await page.viewport(1300, 700)
    await render(<Example focusOnOpen={false} />)
    await opener().click()
    await expect.element(drawer()).toBeVisible()
    await expect.element(opener()).toHaveFocus()
  })
})

describe('Footprint', () => {
  it('draws a change only from a whole footprint', async () => {
    const { container } = await render(
      <>
        <Footprint status="changed" footprint={null} />
        <Footprint status="changed" footprint="123" />
      </>,
    )
    expect(container.querySelector('svg')).toBeNull()
  })

  it('draws little and much change apart, and is hidden from screen readers', async () => {
    const { container } = await render(
      <Footprint status="changed" footprint={`19${'0'.repeat(358)}`} />,
    )
    const svg = container.querySelector('svg')
    expect(svg).toHaveAttribute('aria-hidden', 'true')
    const paths = [...container.querySelectorAll('path')].map((p) => p.getAttribute('d') ?? '')
    expect(paths.map((d) => d.split('M').length - 1)).toEqual([1, 1])
  })

  it('draws a mark for added and removed', async () => {
    const { container } = await render(
      <>
        <Footprint status="added" footprint={null} />
        <Footprint status="removed" footprint={null} size="md" />
      </>,
    )
    expect(container.querySelectorAll('svg')).toHaveLength(2)
  })
})
