/**
 * The filters of a builds list: the query parameters of `GET /api/projects/:workspace/:project`, and
 * the filter JSON of a saved view. One definition for both; the server's zod schema is built
 * from these constants, and `@circi/api`'s `View.Filters` is checked against the type.
 */

export const BUILD_FILTER_STATUSES = [
  'pending',
  'uploading',
  'processing',
  'complete',
  'error',
  'expired',
] as const
export const BUILD_FILTER_REVIEWS = ['pending', 'approved', 'rejected'] as const

/** What the dashboard calls a build: one word for its status, conclusion and review. */
export const BUILD_STATES = [
  'uploading',
  'processing',
  'failed',
  'expired',
  'rejected',
  'no_changes',
  'approved',
  'review',
] as const
export type BuildStateName = (typeof BUILD_STATES)[number]

/** What the filter `without` can ask for. */
export const BUILD_FILTER_WITHOUT = ['author', 'branch'] as const

export interface BuildFilterValues {
  /** What the dashboard calls the build; the keys of its groups by status. */
  state?: BuildStateName
  /** Only builds with no known author, or no branch. */
  without?: (typeof BUILD_FILTER_WITHOUT)[number]
  status?: (typeof BUILD_FILTER_STATUSES)[number]
  review?: (typeof BUILD_FILTER_REVIEWS)[number]
  /** Exactly this branch. */
  branch?: string
  /** A branch whose name contains this text, in any case. */
  branchContains?: string
  /** Free text: a build number, PR number, commit prefix, build name, branch or author. */
  q?: string
  author?: string
  reviewer?: string
  name?: string
  /** ISO datetimes. */
  from?: string
  to?: string
}

/**
 * How a builds list is ordered (`order` in the query string): newest or oldest first, the most
 * changed screenshots first, or by status (builds that need attention first). The same four for a
 * project's list and a workspace's.
 */
export const BUILD_ORDERS = ['newest', 'oldest', 'most-changes', 'status'] as const
export type BuildOrder = (typeof BUILD_ORDERS)[number]
