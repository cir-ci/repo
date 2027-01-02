import type { Build } from '@circi/api'

import type { ShotGroup } from '#features/builds/review-model.ts'

/** What the strip of screenshots draws, entry by entry, and which entries are in view. Pure. */
export type StripEntry =
  | { type: 'heading'; group: ShotGroup; folds: boolean }
  | { type: 'shot'; shot: Build.DiffItem; group: ShotGroup; position: number }

/** How long each kind of entry is along the strip, in px. */
export interface StripSizes {
  heading: number
  shot: number
}

export function stripEntries(
  groups: readonly ShotGroup[],
  { headings, unchangedOpen }: { headings: boolean; unchangedOpen: boolean },
): StripEntry[] {
  const entries: StripEntry[] = []
  let position = 0
  for (const group of groups) {
    const folds = group.kind === 'unchanged'
    if (folds || headings) entries.push({ type: 'heading', group, folds })
    if (folds && !unchangedOpen) continue
    for (const shot of group.items)
      entries.push({ type: 'shot', shot, group, position: position++ })
  }
  return entries
}

/** Where each entry starts, and after them the length of them all. */
export function stripOffsets(entries: readonly StripEntry[], sizes: StripSizes): number[] {
  const offsets = [0]
  let at = 0
  for (const entry of entries) {
    at += sizes[entry.type]
    offsets.push(at)
  }
  return offsets
}

/** The first and one past the last entry between `from` and `to`, with `extra` px on both sides. */
export function stripWindow(
  offsets: readonly number[],
  from: number,
  to: number,
  extra: number,
): [start: number, end: number] {
  const count = offsets.length - 1
  const indexAt = (px: number) => {
    let low = 0
    let high = count
    while (low < high) {
      const middle = (low + high + 1) >> 1
      if ((offsets[middle] ?? 0) <= px) low = middle
      else high = middle - 1
    }
    return low
  }
  return [Math.min(indexAt(from - extra), count), Math.min(count, indexAt(to + extra) + 1)]
}
