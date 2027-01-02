import { describe, expect, it } from 'vitest'
import { render } from 'vitest-browser-react'
import { page } from 'vitest/browser'

import { CirciTheme, ScreenshotPair } from '#src/index.ts'
import { pairView, seamBands } from '#src/ScreenshotPair.tsx'

const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=='
const picture = (alt: string) => ({ src: PIXEL, alt, width: 400, height: 200 })

const show = (height: number, areas: [number, number, number, number][] | null, width = 390) =>
  render(
    <CirciTheme design="next">
      <div style={{ width: 414 }}>
        <ScreenshotPair
          before={{ ...picture('before'), thumbnail: `${PIXEL}#small`, width, height }}
          after={{ ...picture('after'), thumbnail: `${PIXEL}#small`, width, height }}
          areas={areas}
        />
      </div>
    </CirciTheme>,
  )
/** Where a mark is on the screenshot itself, as the picture beside it is drawn. */
const marks = () => {
  const image = document.querySelector('img')!.getBoundingClientRect()
  return [...document.querySelectorAll('i')].map((i) => {
    const box = i.getBoundingClientRect()
    return Number(((box.top - image.top) / image.height).toFixed(2))
  })
}
const inSight = () => {
  const box = document.querySelector('img')!.parentElement!.getBoundingClientRect()
  return [...document.querySelectorAll('i')].every((i) => {
    const mark = i.getBoundingClientRect()
    return mark.top >= box.top - 1 && mark.bottom <= box.bottom + 1
  })
}
const src = () => document.querySelector('img')?.getAttribute('src')

const width = (alt: string) =>
  page.getByRole('img', { name: alt }).element().getBoundingClientRect().width

describe('ScreenshotPair', () => {
  it('joins areas that touch or overlap into one mark, top to bottom', () => {
    expect(
      seamBands([
        [0, 0.5, 1, 0.1],
        [0, 0.1, 0.2, 0.2],
        [0.5, 0.25, 0.2, 0.1],
      ]).map((band) => band.map((n) => Number(n.toFixed(2)))),
    ).toEqual([
      [0.1, 0.35],
      [0.5, 0.6],
    ])
  })

  it('shows both pictures, with the seam marked where they differ', async () => {
    await render(
      <CirciTheme design="next">
        <div style={{ width: 814 }}>
          <ScreenshotPair
            before={picture('Cart in the baseline')}
            after={picture('Cart in this build')}
            areas={[[0, 0.25, 1, 0.5]]}
          />
        </div>
      </CirciTheme>,
    )
    const before = page.getByRole('img', { name: 'Cart in the baseline' }).element()
    const after = page.getByRole('img', { name: 'Cart in this build' }).element()
    expect(before.getBoundingClientRect().width).toBe(400)
    expect(after.getBoundingClientRect().width).toBe(400)
    const mark = document.querySelector('i')?.getBoundingClientRect()
    expect(mark?.height).toBeCloseTo(100, 0)
    expect((mark?.top ?? 0) - before.getBoundingClientRect().top).toBeCloseTo(50, 0)
  })

  it('is one picture for an added or a removed screenshot', async () => {
    await render(
      <CirciTheme design="next">
        <ScreenshotPair before={null} after={picture('Cart in this build')} />
      </CirciTheme>,
    )
    await expect.element(page.getByRole('img', { name: 'Cart in this build' })).toBeVisible()
    expect(document.querySelectorAll('img')).toHaveLength(1)
    expect(document.querySelector('i')).toBeNull()
  })

  describe('of a long screenshot', () => {
    it.each([
      ['a phone', 844, 0.8],
      ['a full page', 1950, 0.8],
      ['the end of a full page', 6000, 0.98],
    ])('%s shows the part that changed, marked beside it', async (_, height, at) => {
      await show(height, [[0, at, 1, 0.02]])
      expect(marks()).toEqual([at])
      expect(inSight()).toBe(true)
      // The thumbnail is only the top.
      expect(src()).toBe(PIXEL)
      await expect
        .element(page.getByText(`${at * 100}% down the screenshot`, { exact: true }))
        .toBeVisible()
    })

    it('shows the top when that changed, and says that there is more below', async () => {
      await show(844, [
        [0, 0.1, 1, 0.05],
        [0, 0.9, 1, 0.05],
      ])
      await expect.element(page.getByText('More changes further down')).toBeVisible()
      expect(document.querySelectorAll('i')).toHaveLength(1)
      expect(src()).toBe(`${PIXEL}#small`)
      // The thumbnail of this one is 720 of 1039 pixels high.
      const image = document.querySelector('img')!.getBoundingClientRect()
      const mark = document.querySelector('i')!.getBoundingClientRect()
      expect((mark.top - image.top) / image.width).toBeCloseTo((0.1 * 844) / 390, 2)
    })

    it("says it is only the top when it isn't known where it changed", async () => {
      await show(1950, null)
      await expect.element(page.getByText('Only the top of the screenshot')).toBeVisible()
    })

    it('is whole, without a note, when it is short', async () => {
      await show(300, [[0, 0.9, 1, 0.1]])
      expect(marks()).toEqual([0.9])
      expect(document.querySelector('[class*="_note_"]')).toBeNull()
    })
  })

  it.each([
    [1950, 1],
    [300, 0],
  ])('says when an added one, %i high, is cut', async (height, notes) => {
    await render(
      <CirciTheme design="next">
        <ScreenshotPair before={null} after={{ ...picture('after'), width: 390, height }} />
      </CirciTheme>,
    )
    expect(page.getByText('Only the top of the screenshot').elements()).toHaveLength(notes)
  })

  it('draws two sizes on the canvas they were compared on', async () => {
    await render(
      <CirciTheme design="next">
        <div style={{ width: 814 }}>
          <ScreenshotPair
            before={{ ...picture('before'), width: 200, height: 100 }}
            after={{ ...picture('after'), width: 400, height: 200 }}
            areas={[[0, 0.5, 1, 0.5]]}
          />
        </div>
      </CirciTheme>,
    )
    expect([width('before'), width('after')]).toEqual([200, 400])
  })

  it('has no marks in a brief when the sizes are not known', async () => {
    await render(
      <CirciTheme design="next">
        <ScreenshotPair
          before={{ src: PIXEL, alt: 'before' }}
          after={{ src: PIXEL, alt: 'after' }}
          areas={[[0, 0.5, 1, 0.5]]}
        />
      </CirciTheme>,
    )
    expect(document.querySelector('i')).toBeNull()
  })

  it('keeps the first change in the part it shows', () => {
    for (const ratio of [0.5, 1, 1.5, 2.2, 5, 20])
      for (const at of [0, 0.3, 0.6, 0.95]) {
        const { top, height } = pairView(ratio, [[0, at, 1, 0.02]])
        expect(at).toBeGreaterThanOrEqual(top)
        expect(at).toBeLessThan(top + height)
        expect(top + height).toBeLessThanOrEqual(1.0001)
      }
  })
})
