import type { Build } from '@circi/api'

import { ZOOM_STEPS } from '#features/builds/zoom.ts'

import type { Area, Band } from '../seam.ts'

/** The measures and steps of the stage, where a build's screenshots are compared. Pure: no rendering. */

export interface Size {
  width: number
  height: number
}

/** What the stage keeps free around its images, in px. */
export const STAGE = { pad: 20, padPhone: 12, caption: 28, seam: 28, stackGap: 36 } as const

/** An image whose size was never recorded, until it has loaded. */
const UNKNOWN: Size = { width: 1280, height: 800 }

export const imageSize = (image: Build.ImageRef): Size =>
  image.width && image.height ? { width: image.width, height: image.height } : UNKNOWN

/** The canvas two images are compared on: as wide and high as the larger of each. */
export function canvasOf(images: readonly (Build.ImageRef | null)[]): Size {
  const sizes = images.flatMap((i) => (i ? [imageSize(i)] : []))
  if (sizes.length === 0) return UNKNOWN
  return {
    width: Math.max(...sizes.map((s) => s.width)),
    height: Math.max(...sizes.map((s) => s.height)),
  }
}

/** How the panes share the stage: one image, two beside each other, or two stacked (a phone). */
export type Panes = 'one' | 'beside' | 'stacked'

/** The room one pane has in a stage of `room` px. */
export function paneRoom(room: Size, panes: Panes, phone: boolean): Size {
  const pad = (phone ? STAGE.padPhone : STAGE.pad) * 2
  const width = Math.max(1, room.width - pad)
  const height = Math.max(1, room.height - pad - STAGE.caption)
  if (panes === 'beside') return { width: Math.max(1, (width - STAGE.seam) / 2), height }
  if (panes === 'stacked') return { width, height: Math.max(1, (height - STAGE.stackGap) / 2) }
  return { width, height }
}

/** Below this share of the scale that fits the width, a whole page is too small to read. */
const READABLE = 0.5

/**
 * The scale that fits the canvas in a pane. A single image with nothing beside it isn't enlarged. A
 * long page is fitted to the width and scrolls, as its whole height would make it a thin stripe.
 */
export function fitScale(pane: Size, canvas: Size, max: number): number {
  const width = pane.width / canvas.width
  const height = pane.height / canvas.height
  const wide = Math.min(width, 1)
  return height < wide * READABLE ? wide : Math.min(width, height, max)
}

/** The next zoom step above or below the scale on screen, as a percentage; the ends stay put. */
export function stepFrom(scale: number, direction: 1 | -1): number {
  const percent = scale * 100
  const next =
    direction === 1
      ? ZOOM_STEPS.find((s) => s > percent + 1)
      : ZOOM_STEPS.findLast((s) => s < percent - 1)
  return next ?? (direction === 1 ? (ZOOM_STEPS.at(-1) ?? 400) : (ZOOM_STEPS[0] ?? 25))
}

/** The changed area after (or before) `current`; past either end it is none: all of them. */
export function stepArea(
  current: number | undefined,
  count: number,
  delta: 1 | -1,
): number | undefined {
  if (count === 0) return undefined
  if (current === undefined) return delta === 1 ? 0 : count - 1
  const next = current + delta
  return next < 0 || next >= count ? undefined : next
}

/** Whether the area in focus is beside this stretch of the seam. */
export const inBand = (band: Band, area: number | undefined): boolean =>
  area !== undefined && band.areas.includes(area)

/** Which screenshot, compared with what: a re-run that changes an image makes it unseen again. */
export const seenKey = (d: Pick<Build.DiffItem, 'name' | 'base' | 'head'>): string =>
  JSON.stringify([d.name, d.base?.sha256 ?? null, d.head?.sha256 ?? null])

/** Two images that can be compared, and the picture of their difference. */
export const isComparable = (d: Build.DiffItem): boolean =>
  d.status === 'changed' && !d.errorMessage && d.base !== null && d.head !== null && d.diff !== null

/** What became of an image on the stage; nothing while it loads. */
export type FileState = 'loaded' | 'failed'

/**
 * Whether the person can see the screenshot on the stage, or why not. The one answer for both rules
 * about approving: one screenshot is approved only while it is `seen`, and Approve all asks about
 * every screenshot that never was.
 */
export type Sight =
  | 'seen'
  | 'loading'
  | 'failed'
  | 'baseline-loading'
  | 'baseline-failed'
  /** Only the baseline shows (Flip, or the slider pushed to its end). */
  | 'baseline-only'
  /** Something lies over the stage, or it isn't there. */
  | 'covered'

export function sightOf(
  shot: Build.DiffItem,
  files: Readonly<Record<string, FileState>>,
  { covered, baselineOnly }: { covered: boolean; baselineOnly: boolean },
): Sight {
  // A removed screenshot has only its baseline to look at.
  const image = shot.head ?? shot.base
  const baseline = isComparable(shot) ? shot.base : null
  if (covered || !image) return 'covered'
  const state = files[image.sha256]
  if (state !== 'loaded') return state ?? 'loading'
  const under = baseline && files[baseline.sha256]
  if (baseline && under !== 'loaded')
    return under === 'failed' ? 'baseline-failed' : 'baseline-loading'
  return baselineOnly ? 'baseline-only' : 'seen'
}

/** A box on the canvas, in its px. */
export interface Box extends Size {
  x: number
  y: number
}

/** A changed area larger than this, in px of the canvas, is looked at piece by piece. */
const PIECE = 400
/** How much of a piece (or of the window, for a larger piece) must show for it to be in view. */
const IN_VIEW = 0.5

/**
 * What there is to look at in a screenshot, in reading order: its changed areas, large ones in
 * pieces. Without areas (a new or removed screenshot, or an old build) it is the whole image.
 */
export function piecesOf(shot: Build.DiffItem, canvas: Size): Box[] {
  const areas = isComparable(shot) && shot.changedAreas?.length ? shot.changedAreas : [WHOLE]
  return areas
    .flatMap(([x, y, width, height]) => {
      const [columns, rows] = [width * canvas.width, height * canvas.height].map((n) =>
        Math.max(1, Math.ceil(n / PIECE)),
      )
      const size = {
        width: (width * canvas.width) / (columns ?? 1),
        height: (height * canvas.height) / (rows ?? 1),
      }
      return Array.from({ length: (columns ?? 1) * (rows ?? 1) }, (_, i) => ({
        ...size,
        x: x * canvas.width + (i % (columns ?? 1)) * size.width,
        y: y * canvas.height + Math.floor(i / (columns ?? 1)) * size.height,
      }))
    })
    .toSorted((a, b) => a.y - b.y || a.x - b.x)
}
const WHOLE: Area = [0, 0, 1, 1]

const overlaps = (from: number, size: number, viewFrom: number, viewSize: number) =>
  Math.min(from + size, viewFrom + viewSize) - Math.max(from, viewFrom) >=
  IN_VIEW * Math.min(size, viewSize)

export const isInView = (box: Box, view: Box): boolean =>
  overlaps(box.x, box.width, view.x, view.width) && overlaps(box.y, box.height, view.y, view.height)

/** Where a view of `room` begins that has this in its middle, or its start if it is larger. */
const middle = (at: number, length: number, room: number) =>
  Math.max(0, length > room ? at : at - (room - length) / 2)

/**
 * Where to scroll so that the first of these shows: with as many of its neighbors as fit beside it,
 * in the middle. Undefined when it shows at `from` already.
 */
export function viewOn(
  boxes: readonly Box[],
  size: Size,
  from: Pick<Box, 'x' | 'y'>,
): Pick<Box, 'x' | 'y'> | undefined {
  const [first, ...others] = boxes
  if (!first || isInView(first, { ...size, ...from })) return undefined
  let all = first
  for (const box of others) {
    const x = Math.min(all.x, box.x)
    const y = Math.min(all.y, box.y)
    const joined = {
      x,
      y,
      width: Math.max(all.x + all.width, box.x + box.width) - x,
      height: Math.max(all.y + all.height, box.y + box.height) - y,
    }
    if (joined.width > size.width || joined.height > size.height) break
    all = joined
  }
  return { x: middle(all.x, all.width, size.width), y: middle(all.y, all.height, size.height) }
}

/** Where a room of another size begins that is as far along `length` as the one before. */
const along = (at: number, room: number, newRoom: number, length: number) =>
  length > room ? Math.min(1, at / (length - room)) * Math.max(0, length - newRoom) : 0

/**
 * Where a view of another size begins that shows the same place: as far along the canvas as before,
 * so the start stays the start, and the end the end.
 */
export function samePlace(was: Box, now: Size, canvas: Size): Pick<Box, 'x' | 'y'> {
  return {
    x: along(was.x, was.width, now.width, canvas.width),
    y: along(was.y, was.height, now.height, canvas.height),
  }
}

/** A region being placed without drawing it, in the pixels of its image. */
export interface Placed extends Size {
  x: number
  y: number
}

const MIN_PLACED = 20
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))

/** The region kept inside the image, and never too small to see. */
export function kept(box: Placed, image: Size): Placed {
  const width = clamp(box.width, Math.min(MIN_PLACED, image.width), image.width)
  const height = clamp(box.height, Math.min(MIN_PLACED, image.height), image.height)
  return {
    width,
    height,
    x: clamp(box.x, 0, image.width - width),
    y: clamp(box.y, 0, image.height - height),
  }
}

/** Where a region starts: 240 by 150, in the middle. */
export function startPlaced(image: Size): Placed {
  const width = Math.min(240, image.width)
  const height = Math.min(150, image.height)
  return { width, height, x: (image.width - width) / 2, y: (image.height - height) / 2 }
}

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}

/** An arrow key moves the region 10 px (1 with `fine`) or resizes it; undefined for another key. */
export function nudgePlaced(
  box: Placed,
  key: string,
  { resize, fine }: { resize: boolean; fine: boolean },
  image: Size,
): Placed | undefined {
  const arrow = ARROWS[key]
  if (!arrow) return undefined
  const step = fine ? 1 : 10
  const [dx, dy] = [arrow[0] * step, arrow[1] * step]
  return kept(
    resize
      ? { ...box, width: box.width + dx, height: box.height + dy }
      : { ...box, x: box.x + dx, y: box.y + dy },
    image,
  )
}

/** The region grown (or shrunk) around its middle. */
export const growPlaced = (box: Placed, by: number, image: Size): Placed =>
  kept(
    {
      x: box.x - (box.width * by - box.width) / 2,
      y: box.y - (box.height * by - box.height) / 2,
      width: box.width * by,
      height: box.height * by,
    },
    image,
  )

export const placedText = (box: Placed): string =>
  `${Math.round(box.width)} × ${Math.round(box.height)} at ${Math.round(box.x)}, ${Math.round(box.y)}`

/** As fractions of the image, the way regions are stored. */
export const placedRegion = (box: Placed, image: Size) => ({
  x: box.x / image.width,
  y: box.y / image.height,
  width: box.width / image.width,
  height: box.height / image.height,
})

/** The middle of an area, in px of the canvas. */
export const areaCenter = ([x, y, width, height]: Area, canvas: Size) => ({
  x: (x + width / 2) * canvas.width,
  y: (y + height / 2) * canvas.height,
})
