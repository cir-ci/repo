import type { Build } from '@circi/api'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useState } from 'react'

import { reviewsQuery } from '#features/reviews/api.ts'
import { type ReviewQueueStore, useReviewQueue } from '#lib/stores/review-queue-store.ts'

/**
 * Where the build stands in the queue it was opened from in Reviews, or else among the reviews
 * asked of you, as they are now. Once you have decided it, it leaves the
 * live queue and the next one takes its place, so "next" goes on from there. Undefined for a build that
 * nobody asked you about.
 */
export function useQueue({ project, build }: Build.Detail): useQueue.Result | undefined {
  const navigate = useNavigate()
  const opened = useReviewQueue({
    workspace: project.workspaceSlug,
    project: project.slug,
    number: build.number,
  })
  const { data } = useQuery(reviewsQuery('for-you'))
  const requests = (data?.requests ?? []).map((r) => ({
    workspace: r.workspace.slug,
    project: r.project.slug,
    number: r.build.number,
    title: r.build.title,
  }))
  const found = requests.findIndex(
    (r) =>
      r.number === build.number &&
      r.project === project.slug &&
      r.workspace === project.workspaceSlug,
  )
  const [at, setAt] = useState<number>()
  if (found >= 0 && found !== at) setAt(found)
  const open = ({ workspace, project: slug, number }: ReviewQueueStore.Build) =>
    void navigate({
      to: '/$workspace/$project/builds/$number',
      params: { workspace, project: slug, number: String(number) },
    })
  if (opened) {
    const { at: position, of: total, next, previous, from } = opened
    return { position, total, next, previous, from, open }
  }
  if (at === undefined) return undefined
  const inQueue = found >= 0
  const next = requests[inQueue ? found + 1 : Math.min(at, requests.length - 1)]
  const previous = requests[(inQueue ? found : at) - 1]
  return {
    position: inQueue ? found + 1 : undefined,
    total: requests.length,
    next,
    previous,
    from: undefined,
    open,
  }
}

export namespace useQueue {
  export interface Result {
    /** From 1; undefined once the build has left the queue. */
    position: number | undefined
    total: number
    next: ReviewQueueStore.Build | undefined
    previous: ReviewQueueStore.Build | undefined
    /** The Reviews page it was opened from, as its address. */
    from: string | undefined
    open: (build: ReviewQueueStore.Build) => void
  }
}
