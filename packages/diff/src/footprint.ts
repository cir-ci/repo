/**
 * Where two screenshots differ, small enough to store with the comparison and to draw in a list:
 * a coarse grid of how much changed, and the boxes around the changed areas. Read from the diff
 * image the comparison already drew, so it finds exactly the pixels the score counts (none inside
 * ignore regions, no anti-aliasing) whichever engine compared them.
 */

export const FOOTPRINT_COLUMNS = 24
export const FOOTPRINT_ROWS = 15
/** Most areas kept; with more, the ones with the fewest changed pixels are left out. */
export const MAX_CHANGED_AREAS = 20

const CELLS = FOOTPRINT_COLUMNS * FOOTPRINT_ROWS

/** What both engines paint a differing pixel (pixelmatch's `diffColor`); all others are gray or yellow. */
const CHANGED = new Uint32Array(new Uint8Array([255, 0, 0, 255]).buffer)[0]

export namespace footprintOf {
  /** `[x, y, width, height]` as fractions (0 to 1) of the canvas the comparison ran on. */
  export type Area = [x: number, y: number, width: number, height: number]

  export interface Result {
    /**
     * One digit per cell, row by row from the top left: 0 where nothing changed, else 1 to 9 by
     * how much of the cell did (any change is at least 1).
     */
    footprint: string
    /** The boxes around the changed areas, top to bottom, then left to right. */
    areas: footprintOf.Area[]
  }
}

const round = (n: number) => Math.round(n * 1e5) / 1e5

/**
 * The footprint of a diff image (RGBA, `width` × `height`). One pass over its pixels, a fixed amount
 * of memory, and a result of bounded size however large the image is.
 */
export function footprintOf(output: Uint8Array, width: number, height: number): footprintOf.Result {
  const bytes = output.byteOffset % 4 === 0 ? output : output.slice()
  const pixels = new Uint32Array(bytes.buffer, bytes.byteOffset, width * height)
  const xs = edges(width, FOOTPRINT_COLUMNS)
  const ys = edges(height, FOOTPRINT_ROWS)
  const cells: Cell[] = []
  for (const [top, bottom] of ys) {
    for (const [left, right] of xs) {
      cells.push(readCell(pixels, width, left, top, right, bottom))
    }
  }
  return {
    footprint: cells
      .map((c, i) => {
        const [left, right] = xs[i % FOOTPRINT_COLUMNS] ?? [0, 1]
        const [top, bottom] = ys[Math.floor(i / FOOTPRINT_COLUMNS)] ?? [0, 1]
        return Math.ceil((c.changed * 9) / ((right - left) * (bottom - top)))
      })
      .join(''),
    areas: joinCells(cells)
      .toSorted((a, b) => b.changed - a.changed)
      .slice(0, MAX_CHANGED_AREAS)
      .toSorted((a, b) => a.top - b.top || a.left - b.left)
      .map((a) => [
        round(a.left / width),
        round(a.top / height),
        round((a.right - a.left) / width),
        round((a.bottom - a.top) / height),
      ]),
  }
}

/** Changed pixels, and the box around them (`right` and `bottom` are exclusive). */
interface Cell {
  changed: number
  left: number
  top: number
  right: number
  bottom: number
}

/** Where each of `count` cells starts and ends; on fewer pixels than cells, cells share a pixel. */
function edges(size: number, count: number): [number, number][] {
  return Array.from({ length: count }, (_, i) => {
    const start = Math.floor((i * size) / count)
    return [start, Math.max(start + 1, Math.floor(((i + 1) * size) / count))]
  })
}

function readCell(
  pixels: Uint32Array,
  width: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Cell {
  let changed = 0
  let left = x1
  let right = x0
  let top = y1
  let bottom = y0
  for (let y = y0; y < y1; y += 1) {
    const row = y * width
    for (let i = row + x0; i < row + x1; i += 1) {
      if (pixels[i] !== CHANGED) continue
      const x = i - row
      changed += 1
      if (x < left) left = x
      if (x >= right) right = x + 1
      if (y < top) top = y
      bottom = y + 1
    }
  }
  return { changed, left, top, right, bottom }
}

/** Joins changed cells that touch (corners included) into areas. */
function joinCells(cells: readonly Cell[]): Cell[] {
  const areas: Cell[] = []
  const seen = new Uint8Array(CELLS)
  for (let first = 0; first < CELLS; first += 1) {
    const start = cells[first]
    if (!start?.changed || seen[first]) continue
    seen[first] = 1
    const area = { ...start, changed: 0 }
    const open = [first]
    for (let at = open.pop(); at !== undefined; at = open.pop()) {
      const cell = cells[at]
      if (!cell) continue
      area.changed += cell.changed
      area.left = Math.min(area.left, cell.left)
      area.top = Math.min(area.top, cell.top)
      area.right = Math.max(area.right, cell.right)
      area.bottom = Math.max(area.bottom, cell.bottom)
      const column = at % FOOTPRINT_COLUMNS
      const row = Math.floor(at / FOOTPRINT_COLUMNS)
      for (let r = Math.max(0, row - 1); r <= Math.min(FOOTPRINT_ROWS - 1, row + 1); r += 1) {
        for (
          let c = Math.max(0, column - 1);
          c <= Math.min(FOOTPRINT_COLUMNS - 1, column + 1);
          c += 1
        ) {
          const next = r * FOOTPRINT_COLUMNS + c
          if (seen[next] || !cells[next]?.changed) continue
          seen[next] = 1
          open.push(next)
        }
      }
    }
    areas.push(area)
  }
  return areas
}
