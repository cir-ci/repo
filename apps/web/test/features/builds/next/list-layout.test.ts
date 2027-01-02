import { describe, expect, it } from 'vitest'

import type { BuildRow } from '#features/builds/list/use-build-actions.tsx'
import { NEXT_DISPLAY, parseNextDisplay } from '#features/builds/next/list/display.ts'
import {
  buildAt,
  placeSections,
  rowsInView,
  rowTop,
  type Section,
  totalHeight,
  wantedIn,
} from '#features/builds/next/list/layout.ts'

const SIZES = { header: 32, row: 44 }

const rows = (from: number, length: number): BuildRow[] =>
  Array.from({ length }, (_, i) => ({
    id: `b${from + i}`,
    number: from + i,
    name: 'default',
    commitSha: '',
    branch: null,
    prNumber: null,
    status: 'complete',
    conclusion: null,
    reviewStatus: 'pending',
    createdAt: '',
    counts: { added: 0, removed: 0, changed: 0, unchanged: 0, failed: 0, total: 0 },
    author: null,
  }))

const section = (key: string, over: Partial<Section>): Section => ({
  key,
  label: key,
  count: over.builds?.length ?? 0,
  builds: [],
  more: false,
  folded: false,
  ...over,
})

describe('the layout of a long builds list', () => {
  it('stacks the groups, each with its header, and keeps room for what is not loaded', () => {
    const placed = placeSections(
      [
        section('review', { builds: rows(0, 50), count: 120, more: true }),
        section('failed', { count: 3, more: true }),
        section('approved', { builds: rows(100, 2), folded: true }),
      ],
      SIZES,
    )
    expect(placed.map((p) => [p.top, p.rowsTop, p.waiting])).toEqual([
      [0, 32, 8],
      [32 + 58 * 44, 64 + 58 * 44, 3],
      [64 + 61 * 44, 96 + 61 * 44, 0],
    ])
    expect(totalHeight(placed)).toBe(96 + 61 * 44)
  })

  it('has no header for the one group of an ungrouped list, and nothing for an empty one', () => {
    const [only] = placeSections([section('', { builds: rows(0, 2) })], SIZES)
    expect(only?.rowsTop).toBe(0)
    expect(totalHeight([])).toBe(0)
  })

  it('draws only the rows in view', () => {
    const placed = placeSections([section('review', { builds: rows(0, 1000) })], SIZES)
    expect(rowsInView(placed[0]!, { top: 0, bottom: 440 }, 44)).toEqual([0, 10])
    expect(rowsInView(placed[0]!, { top: 32 + 44 * 500, bottom: 32 + 44 * 510 }, 44)).toEqual([
      500, 510,
    ])
    expect(rowsInView(placed[0]!, { top: 1e6, bottom: 2e6 }, 44)).toEqual([1000, 1000])
  })

  it('wants the next page once its placeholders come into view', () => {
    const placed = placeSections(
      [
        section('review', { builds: rows(0, 50), count: 120, more: true }),
        section('failed', { count: 3, more: true }),
      ],
      SIZES,
    )
    expect(wantedIn(placed, { top: 0, bottom: 800 }, 44)).toEqual([])
    expect(wantedIn(placed, { top: 1500, bottom: 2300 }, 44)).toEqual(['review'])
    expect(wantedIn(placed, { top: 2000, bottom: 2900 }, 44)).toEqual(['review', 'failed'])
  })

  it('finds a row and the row at a place, past folded groups', () => {
    const placed = placeSections(
      [
        section('review', { builds: rows(0, 3), folded: true }),
        section('failed', { builds: rows(10, 3) }),
      ],
      SIZES,
    )
    expect(rowTop(placed, 'b11', 44)).toBe(64 + 44)
    expect(rowTop(placed, 'b1', 44)).toBeUndefined()
    expect(buildAt(placed, 0, 44)).toBe('b10')
    expect(buildAt(placed, 65, 44)).toBe('b11')
    expect(buildAt(placed, 5000, 44)).toBeUndefined()
  })
})

describe('the display options', () => {
  it('reads what was stored and falls back to the defaults for anything wrong', () => {
    expect(parseNextDisplay(null)).toEqual(NEXT_DISPLAY)
    expect(parseNextDisplay('{')).toEqual(NEXT_DISPLAY)
    expect(
      parseNextDisplay('{"groupBy":"day","order":"backwards","show":["age","commit","cost"]}'),
    ).toEqual({ groupBy: 'day', order: 'newest', show: ['commit', 'age'] })
  })
})
