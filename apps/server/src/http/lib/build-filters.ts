import {
  BUILD_FILTER_REVIEWS,
  BUILD_FILTER_STATUSES,
  BUILD_FILTER_WITHOUT,
  BUILD_STATES,
} from '@circi/core'
import type { listBuildsForProject } from '@circi/db/queries'
import { z } from 'zod'

import { queryText } from './validation.ts'

/**
 * The builds filters, as a zod shape: the query of the builds list and the filter JSON of a
 * saved view are both parsed with this one definition (values come from `@circi/core`).
 */
export const buildFilterShape = {
  status: z.enum(BUILD_FILTER_STATUSES).optional(),
  state: z.enum(BUILD_STATES).optional(),
  without: z.enum(BUILD_FILTER_WITHOUT).optional(),
  review: z.enum(BUILD_FILTER_REVIEWS).optional(),
  branch: queryText.min(1).optional(),
  branchContains: queryText.min(1).max(255).optional(),
  q: queryText.min(1).max(100).optional(),
  author: queryText.min(1).optional(),
  reviewer: queryText.min(1).optional(),
  name: queryText.min(1).optional(),
  from: z.iso.datetime().optional(),
  to: z.iso.datetime().optional(),
}

/** For saved views: unknown keys are refused rather than silently kept. */
export const savedFilters = z.strictObject(buildFilterShape)

/** The parsed filters (a request's query) as the builds queries take them. */
export function toBuildFilters(
  q: Partial<z.infer<z.ZodObject<typeof buildFilterShape>>>,
): listBuildsForProject.Filters {
  return {
    ...(q.status ? { status: q.status } : {}),
    ...(q.state ? { state: q.state } : {}),
    ...(q.without ? { without: q.without } : {}),
    ...(q.review ? { reviewStatus: q.review } : {}),
    ...(q.branch ? { branch: q.branch } : {}),
    ...(q.branchContains ? { branchContains: q.branchContains } : {}),
    ...(q.q ? { text: q.q } : {}),
    ...(q.author ? { author: q.author } : {}),
    ...(q.reviewer ? { reviewer: q.reviewer } : {}),
    ...(q.name ? { name: q.name } : {}),
    ...(q.from ? { from: new Date(q.from) } : {}),
    ...(q.to ? { to: new Date(q.to) } : {}),
  }
}
