import { and, asc, eq, inArray } from 'drizzle-orm'

import { builds, screenshotDiffs } from '#schema/index.ts'
import type { Database } from '#src/client.ts'

/** How many of a build's changed screenshots a list shows; the counts say how many more there are. */
export const PREVIEW_LIMIT = 3

/** What needs a look: unchanged screenshots have nothing to show, unreadable ones no image. */
const PREVIEW_STATUSES = ['changed', 'added', 'removed'] as const

export interface BuildPreview {
  name: string
  status: (typeof PREVIEW_STATUSES)[number]
  /** See `screenshotDiffs.footprint`; null unless the screenshot changed, and for older diffs. */
  footprint: string | null
}

/**
 * The first changed, added or removed screenshots (by name) of each build, in one query that reads
 * each build's own diffs through their (build, name) index and stops at the limit. Builds with
 * none are not in the map.
 */
export async function buildPreviews(
  db: Database,
  buildIds: readonly string[],
): Promise<Map<string, BuildPreview[]>> {
  const result = new Map<string, BuildPreview[]>()
  if (buildIds.length === 0) return result
  const first = db
    .select({
      name: screenshotDiffs.name,
      status: screenshotDiffs.status,
      footprint: screenshotDiffs.footprint,
    })
    .from(screenshotDiffs)
    .where(
      and(
        eq(screenshotDiffs.buildId, builds.id),
        inArray(screenshotDiffs.status, [...PREVIEW_STATUSES]),
      ),
    )
    .orderBy(asc(screenshotDiffs.name))
    .limit(PREVIEW_LIMIT)
    .as('first')
  const rows = await db
    .select({ id: builds.id, name: first.name, status: first.status, footprint: first.footprint })
    .from(builds)
    .crossJoinLateral(first)
    .where(inArray(builds.id, [...buildIds]))
    .orderBy(builds.id, first.name)
  for (const { id, name, footprint, ...row } of rows) {
    const status = PREVIEW_STATUSES.find((s) => s === row.status)
    if (!status) continue
    const list = result.get(id) ?? []
    list.push({ name, status, footprint })
    result.set(id, list)
  }
  return result
}
