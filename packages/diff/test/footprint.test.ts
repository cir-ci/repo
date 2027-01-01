import { pngBytes } from '@circi/testing'
import { describe, expect, it } from 'vitest'

import { footprintOf, MAX_CHANGED_AREAS } from '#src/footprint.ts'
import { diffImages } from '#src/index.ts'

type Rect = [x: number, y: number, w: number, h: number]

/** A diff image as the engines draw it: gray, the rectangles red, one yellow (anti-aliased) pixel. */
function drawn(width: number, height: number, rects: Rect[]): Uint8Array {
  const out = new Uint8Array(width * height * 4).fill(255)
  out.set([255, 255, 0], 0)
  for (const [x, y, w, h] of rects) {
    for (let row = y; row < y + h; row += 1) {
      for (let column = x; column < x + w; column += 1) {
        out.set([255, 0, 0, 255], (row * width + column) * 4)
      }
    }
  }
  return out
}
const rowsOf = (footprint: string) => footprint.match(/.{24}/g) ?? []

describe('footprintOf', () => {
  it('says how much of each cell changed, and boxes the changed pixels', () => {
    // Cells are 10 × 10 pixels: one full, one half, one with a single pixel.
    const rects: Rect[] = [
      [0, 10, 10, 10],
      [20, 30, 10, 5],
      [239, 149, 1, 1],
    ]
    const { footprint, areas } = footprintOf(drawn(240, 150, rects), 240, 150)
    const rows = rowsOf(footprint)
    expect(rows).toHaveLength(15)
    expect(rows[1]).toBe(`9${'0'.repeat(23)}`)
    expect(rows[3]).toBe(`005${'0'.repeat(21)}`)
    expect(rows[14]).toBe(`${'0'.repeat(23)}1`)
    expect(footprint.replaceAll('0', '')).toBe('951')
    expect(areas).toEqual([
      [0, 0.06667, 0.04167, 0.06667],
      [0.08333, 0.2, 0.04167, 0.03333],
      [0.99583, 0.99333, 0.00417, 0.00667],
    ])
  })

  it('joins cells that touch into one area', () => {
    const { areas } = footprintOf(drawn(240, 150, [[5, 5, 100, 40]]), 240, 150)
    expect(areas).toEqual([[0.02083, 0.03333, 0.41667, 0.26667]])
  })

  it('keeps the largest areas when there are too many, still top to bottom', () => {
    // 12 × 8 = 96 separate spots; those of the last two rows are larger.
    const rects = Array.from({ length: 96 }, (_, i): Rect => {
      const row = Math.floor(i / 12)
      const size = row >= 6 ? 3 : 1
      return [(i % 12) * 20, row * 20, size, size]
    })
    const { footprint, areas } = footprintOf(drawn(240, 150, rects), 240, 150)
    expect(footprint).toHaveLength(360)
    expect(areas).toHaveLength(MAX_CHANGED_AREAS)
    expect(areas.every(([, y]) => y >= 0.8)).toBe(true)
    expect(areas.map((a) => a[1])).toEqual(areas.map((a) => a[1]).toSorted((a, b) => a - b))
  })

  it('works on images smaller than the grid, and on a buffer at any offset', () => {
    expect(footprintOf(drawn(1, 2, [[0, 1, 1, 1]]), 1, 2)).toEqual({
      footprint: '0'.repeat(24 * 8) + '9'.repeat(24 * 7),
      areas: [[0, 0.5, 1, 0.5]],
    })
    const image = drawn(240, 150, [[0, 0, 10, 10]])
    const shifted = new Uint8Array(image.length + 1)
    shifted.set(image, 1)
    expect(footprintOf(shifted.subarray(1), 240, 150)).toEqual(footprintOf(image, 240, 150))
  })

  it('is empty when nothing changed', () => {
    expect(footprintOf(drawn(240, 150, []), 240, 150)).toEqual({
      footprint: '0'.repeat(360),
      areas: [],
    })
  })
})

const page = (color: string, mark: Rect, height = 150) =>
  pngBytes({
    width: 240,
    height,
    color,
    mark: { x: mark[0], y: mark[1], w: mark[2], h: mark[3], color: '#ff0000' },
  })

describe('diffImages', () => {
  it('says where a changed pair differs, not what was red in it or ignored', async () => {
    const base = await page('#ffffff', [100, 100, 10, 10])
    const both = await pngBytes({
      width: 240,
      height: 150,
      mark: { x: 100, y: 100, w: 10, h: 20, color: '#ff0000' },
    })
    const found = await diffImages(base, both)
    expect(found.where?.areas).toEqual([[0.41667, 0.73333, 0.04167, 0.06667]])
    expect(found.where?.footprint.replaceAll('0', '')).toBe('9')
    const ignored = await diffImages(base, both, {
      ignore: [{ x: 0, y: 115, width: 240, height: 35 }],
    })
    expect(ignored.where?.footprint.replaceAll('0', '')).toBe('5')
  })

  it('measures on the larger canvas when the size changed', async () => {
    const res = await diffImages(
      await page('#336699', [0, 0, 1, 1]),
      await page('#336699', [0, 0, 1, 1], 300),
    )
    expect(
      rowsOf(res.where?.footprint ?? '')
        .map((r) => r[5])
        .join(''),
    ).toBe('000000059999999')
    expect(res.where?.areas).toEqual([[0, 0.5, 1, 0.5]])
  })

  it('says nothing for an unchanged pair, or one too large to compare', async () => {
    const same = await page('#ffffff', [0, 0, 5, 5])
    expect((await diffImages(same, same)).where).toBeUndefined()
    const wide = await pngBytes({ width: 10_500, height: 1 })
    const tall = await pngBytes({ width: 1, height: 10_500 })
    expect((await diffImages(wide, tall)).where).toBeUndefined()
  })
})
