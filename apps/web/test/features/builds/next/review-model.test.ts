import type { Build } from '@circi/api'
import { describe, expect, it } from 'vitest'

import {
  canvasOf,
  fitScale,
  growPlaced,
  kept,
  nudgePlaced,
  paneRoom,
  placedRegion,
  placedText,
  seenKey,
  startPlaced,
  stepArea,
  stepFrom,
} from '#features/builds/next/review/stage-model.ts'
import {
  stripEntries,
  stripOffsets,
  stripWindow,
} from '#features/builds/next/review/strip-model.ts'
import { groupShots } from '#features/builds/review-model.ts'

const image = (sha256: string, width = 400, height = 300) => ({ sha256, width, height })

function shot(name: string, status: NonNullable<Build.DiffItem['status']>): Build.DiffItem {
  return {
    id: name,
    name,
    status,
    score: null,
    changedPixels: null,
    sizeChanged: false,
    errorMessage: null,
    head: { ...image(`head-${name}`), thumbnail: null, metadata: {} },
    base: { ...image(`base-${name}`), thumbnail: null },
    diff: null,
    review: null,
  }
}

describe('the stage', () => {
  it('compares on a canvas as large as the larger image each way', () => {
    expect(canvasOf([image('a', 400, 300), image('b', 300, 500)])).toEqual({
      width: 400,
      height: 500,
    })
    expect(canvasOf([null, image('b', 300, 500)])).toEqual({ width: 300, height: 500 })
  })

  it('gives each of two screenshots about 600 px in a 1440 px window', () => {
    // The window less the rail and the strip of footprints.
    const pane = paneRoom({ width: 1274, height: 640 }, 'beside', false)
    expect(pane.width).toBe(603)
    expect(fitScale(pane, { width: 1280, height: 800 }, 2) * 1280).toBeCloseTo(603)
  })

  it('steps the zoom from the scale on screen, and stays at the ends', () => {
    expect(stepFrom(0.47, 1)).toBe(50)
    expect(stepFrom(0.47, -1)).toBe(25)
    expect(stepFrom(1, 1)).toBe(150)
    expect(stepFrom(4, 1)).toBe(400)
    expect(stepFrom(0.1, -1)).toBe(25)
  })

  it('steps through the changed areas and back to all of them', () => {
    expect(stepArea(undefined, 2, 1)).toBe(0)
    expect(stepArea(1, 2, 1)).toBeUndefined()
    expect(stepArea(undefined, 2, -1)).toBe(1)
    expect(stepArea(0, 2, -1)).toBeUndefined()
    expect(stepArea(undefined, 0, 1)).toBeUndefined()
  })

  it('takes a screenshot whose image changed as one not seen', () => {
    const before = shot('home', 'changed')
    const after = {
      ...before,
      id: 'again',
      head: { ...image('new'), thumbnail: null, metadata: {} },
    }
    expect(seenKey({ ...before, base: before.base })).toBe(seenKey(before))
    expect(seenKey(after)).not.toBe(seenKey(before))
  })
})

describe('placing a region', () => {
  const canvas = { width: 1000, height: 600 }
  const start = startPlaced(canvas)

  it('starts in the middle, and moves and resizes with the arrows', () => {
    expect(placedText(start)).toBe('240 × 150 at 380, 225')
    const step = (key: string, resize = false, fine = false) =>
      nudgePlaced(start, key, { resize, fine }, canvas)
    expect(step('ArrowRight')?.x).toBe(390)
    expect(step('ArrowRight', false, true)?.x).toBe(381)
    expect(step('ArrowDown', true)?.height).toBe(160)
    expect(step('a')).toBeUndefined()
  })

  it('stays inside the image whatever is asked', () => {
    expect(kept({ x: 990, y: -5, width: 240, height: 2000 }, canvas)).toEqual({
      x: 760,
      y: 0,
      width: 240,
      height: 600,
    })
    expect(growPlaced(start, 100, canvas)).toEqual({ x: 0, y: 0, width: 1000, height: 600 })
    expect(startPlaced({ width: 100, height: 10 })).toMatchObject({ width: 100, height: 10 })
  })

  it('is stored as fractions of the image', () => {
    expect(placedRegion(start, canvas)).toEqual({ x: 0.38, y: 0.375, width: 0.24, height: 0.25 })
  })
})

describe('the strip', () => {
  const groups = groupShots([
    shot('a', 'changed'),
    shot('b', 'added'),
    shot('c', 'unchanged'),
    shot('d', 'unchanged'),
  ])
  const kinds = (headings: boolean, unchangedOpen: boolean) =>
    stripEntries(groups, { headings, unchangedOpen }).map((e) =>
      e.type === 'shot' ? e.shot.name : e.group.kind,
    )

  it('names every group beside full names, and only the folded one beside footprints', () => {
    expect(kinds(true, false)).toEqual(['changed', 'a', 'added', 'b', 'unchanged'])
    expect(kinds(false, true)).toEqual(['a', 'b', 'unchanged', 'c', 'd'])
  })

  it('draws what is in view and a little around it, however many there are', () => {
    const many = groupShots(Array.from({ length: 2000 }, (_, i) => shot(`s${i}`, 'changed')))
    const entries = stripEntries(many, { headings: false, unchangedOpen: false })
    const offsets = stripOffsets(entries, { heading: 28, shot: 50 })
    expect(offsets.at(-1)).toBe(100_000)
    expect(stripWindow(offsets, 0, 500, 100)).toEqual([0, 13])
    expect(stripWindow(offsets, 50_000, 50_500, 100)).toEqual([998, 1013])
    expect(stripWindow(offsets, 99_500, 100_000, 100)).toEqual([1988, 2000])
    expect(stripWindow([0], 0, 500, 100)).toEqual([0, 0])
  })
})
