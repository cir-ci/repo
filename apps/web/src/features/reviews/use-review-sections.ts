import type { Review } from '@circi/api'
import { useQuery, type UseQueryResult } from '@tanstack/react-query'

import { authClient } from '#lib/auth-client.ts'
import { findIn } from '#lib/find.ts'
import { useDrawerPrefs } from '#lib/stores/drawer-store.ts'

import { requestFields, reviewsQuery } from './api.ts'
import { reviewSections, type ReviewSection } from './review-sections.ts'

/** The id a section is folded under. */
export const sectionKey = (section: Pick<ReviewSection, 'id'>) => `reviews-${section.id}`

/** What finding looks at: what today's list has, and the title this design's rows show. */
const fields = (r: Review.Request) => [r.build.title, ...requestFields(r)]

/**
 * One workspace's reviews of a tab as the next design lists them. The drawer and the page both read
 * it, so the keys go where the eye does: `walk` is what J and K visit, without the rows of a folded
 * section, which are not on screen.
 */
export function useReviewSections(
  workspace: string,
  tab: Review.Tab,
  find: string,
  /** The selected review, which stays among them when its section is folded. */
  keep?: string,
): useReviewSections.Result {
  const { data: session } = authClient.useSession()
  const userId = session?.user.id
  const folded = useDrawerPrefs().sections
  const query = useQuery(reviewsQuery(tab))
  const snoozed = useQuery({
    ...reviewsQuery('snoozed'),
    enabled: tab === 'for-you' || tab === 'snoozed',
  })
  const here = (list: Review.List | undefined) =>
    (list?.requests ?? []).filter((r) => r.workspace.slug === workspace)
  const requests = here(query.data)
  const asleep = here(snoozed.data)
  const sections = reviewSections(
    tab,
    findIn(requests, find, fields),
    findIn(asleep, find, fields),
    userId,
  )
  return {
    query,
    sections,
    walk: sections
      // What is snoozed is a queue of its own, with its own actions.
      .filter((s) => s.tab === tab)
      .flatMap((s) =>
        (folded[sectionKey(s)] ?? s.startsOpen) ? s.items : s.items.filter((r) => r.id === keep),
      ),
    total:
      tab === 'snoozed' ? asleep.length : requests.length + (tab === 'for-you' ? asleep.length : 0),
    userId,
  }
}

export namespace useReviewSections {
  export interface Result {
    query: UseQueryResult<Review.List>
    sections: ReviewSection[]
    walk: Review.Request[]
    /** How many there are without the find text. */
    total: number
    /** The signed-in person. */
    userId: string | undefined
  }
}
