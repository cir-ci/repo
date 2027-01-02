import type { Review } from '@circi/api'

import { groupRequests } from './api.ts'

/** A section of Reviews' drawer. J and K walk the sections that are open, in this order. */
export interface ReviewSection {
  /** Names it in what the browser keeps about folded sections. */
  id: string
  label: string
  items: Review.Request[]
  /** The page's tab that lists its requests, for their links. */
  tab: Review.Tab
  startsOpen: boolean
}

const late = (r: Review.Request) => r.overdueByMs > 0

/**
 * The next design's sections of a tab, empty ones left out: what the drawer draws and what the
 * page's keys and "3 of 14" count. `asleep`: what is snoozed, which "For you" shows last, folded.
 */
export function reviewSections(
  tab: Review.Tab,
  requests: readonly Review.Request[],
  asleep: readonly Review.Request[],
  userId?: string,
): ReviewSection[] {
  const section = (
    id: string,
    label: string,
    items: readonly Review.Request[],
    over: Partial<ReviewSection> = {},
  ): ReviewSection => ({ id, label, items: [...items], tab, startsOpen: true, ...over })
  const sections: Record<Review.Tab, () => ReviewSection[]> = {
    'for-you': () => [
      section('overdue', 'Overdue', requests.filter(late)),
      section(
        'on-time',
        'On time',
        requests.filter((r) => !late(r)),
      ),
      section('snoozed', 'Snoozed', asleep, { tab: 'snoozed', startsOpen: false }),
    ],
    snoozed: () => [section('snoozed', 'Snoozed', asleep, { tab: 'snoozed', startsOpen: true })],
    created: () => [section('waiting', 'Waiting', requests)],
    reviewed: () => [
      section(
        'rejected',
        'Rejected',
        requests.filter((r) => r.decision === 'rejected'),
      ),
      section(
        'approved',
        'Approved',
        requests.filter((r) => r.decision === 'approved'),
      ),
      // Closed without a decision of yours: someone else decided, or a newer build came.
      section(
        'closed',
        'Closed',
        requests.filter((r) => r.decision === null),
      ),
    ],
    'all-open': () =>
      groupRequests(requests, 'all-open', userId).map((g) =>
        section(`open-${g.id}`, g.label, g.items),
      ),
  }
  return sections[tab]().filter((s) => s.items.length > 0)
}
