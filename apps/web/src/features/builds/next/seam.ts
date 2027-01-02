/** The changed areas of a screenshot as the seam between its two images shows them. Pure: no rendering. */

/** An area as fractions of the canvas: left, top, width, height. */
export type Area = readonly [number, number, number, number]

/** A stretch of the seam, as fractions of its height, with the areas (by index) beside it. */
export interface Band {
  top: number
  bottom: number
  areas: readonly number[]
}

/** The areas' rows, merged where they meet, from top to bottom. */
export function seamBands(areas: readonly Area[]): Band[] {
  const rows = areas
    .map(([, y, , h], index) => ({ top: y, bottom: y + h, index }))
    .toSorted((a, b) => a.top - b.top)
  const bands: { top: number; bottom: number; areas: number[] }[] = []
  for (const row of rows) {
    const last = bands.at(-1)
    if (last && row.top <= last.bottom) {
      last.bottom = Math.max(last.bottom, row.bottom)
      last.areas.push(row.index)
    } else bands.push({ top: row.top, bottom: row.bottom, areas: [row.index] })
  }
  return bands
}
