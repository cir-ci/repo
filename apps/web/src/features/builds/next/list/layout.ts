import type { BuildRow } from '#features/builds/list/use-build-actions.tsx'

/**
 * Where everything of a long builds list is, without a DOM. Rows and group headers have one height
 * each, so positions are arithmetic, and only the rows near the window are drawn.
 */

/** A group of the list as loaded so far; the one group of an ungrouped list has no label. */
export interface Section {
  key: string
  label: string
  /** How many builds it has on the server (at least the loaded ones). */
  count: number
  builds: readonly BuildRow[]
  /** There are builds after the loaded ones. */
  more: boolean
  folded: boolean
}

export interface Placed {
  section: Section
  /** From the top of the list. */
  top: number
  height: number
  /** Where its rows begin; the header is above them. */
  rowsTop: number
  /** Rows drawn as placeholders after the loaded ones. */
  waiting: number
}

export interface Sizes {
  header: number
  row: number
}

/** The server's page size: a group that isn't loaded yet takes the room of its first page. */
const FIRST_PAGE = 50
/** Placeholders after a loaded part: enough to load the next page before the last row is reached. */
const NEXT_ROWS = 8

export function placeSections(sections: readonly Section[], sizes: Sizes): Placed[] {
  let top = 0
  return sections.map((section) => {
    const left = Math.max(1, section.count - section.builds.length)
    const waiting =
      section.folded || !section.more
        ? 0
        : Math.min(left, section.builds.length === 0 ? FIRST_PAGE : NEXT_ROWS)
    const rowsTop = top + (section.label ? sizes.header : 0)
    const rows = section.folded ? 0 : section.builds.length + waiting
    const placed = { section, top, rowsTop, waiting, height: rowsTop - top + rows * sizes.row }
    top += placed.height
    return placed
  })
}

export const totalHeight = (placed: readonly Placed[]): number => {
  const last = placed.at(-1)
  return last ? last.top + last.height : 0
}

/** The part of the list in sight, in pixels from its top. */
export interface View {
  top: number
  bottom: number
}

/** The rows of a group to draw: the ones in `view`, as `[from, to)` of its loaded builds. */
export function rowsInView(placed: Placed, view: View, row: number): readonly [number, number] {
  if (placed.section.folded) return [0, 0]
  const length = placed.section.builds.length
  const at = (y: number) => Math.min(length, Math.max(0, y))
  return [
    at(Math.floor((view.top - placed.rowsTop) / row)),
    at(Math.ceil((view.bottom - placed.rowsTop) / row)),
  ]
}

/** The groups whose placeholders are in `view`: their next page is wanted. */
export function wantedIn(placed: readonly Placed[], view: View, row: number): string[] {
  return placed
    .filter((p) => {
      if (p.waiting === 0) return false
      const from = p.rowsTop + p.section.builds.length * row
      return from < view.bottom && from + p.waiting * row > view.top
    })
    .map((p) => p.section.key)
}

/** Where a build's row begins, from the top of the list. */
export function rowTop(placed: readonly Placed[], id: string, row: number): number | undefined {
  for (const p of placed) {
    if (p.section.folded) continue
    const index = p.section.builds.findIndex((b) => b.id === id)
    if (index >= 0) return p.rowsTop + index * row
  }
  return undefined
}

/** The first build whose row begins at or after `y`. */
export function buildAt(placed: readonly Placed[], y: number, row: number): string | undefined {
  for (const p of placed) {
    if (p.section.folded || p.section.builds.length === 0) continue
    const index = Math.max(0, Math.ceil((y - p.rowsTop) / row))
    const build = p.section.builds[index]
    if (build) return build.id
  }
  return undefined
}
