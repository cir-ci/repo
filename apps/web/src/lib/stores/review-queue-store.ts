import { create } from 'zustand'

/**
 * The queue a review was opened from, so the build review can say "3 of 14" and lead to the
 * builds around it. Reviews (the next design's) sets it as a build is opened there; it is a picture of that
 * moment, so deciding on a build doesn't move the others. Gone after a reload, and for a build
 * opened from anywhere else: then there is no place to show.
 */
export const useReviewQueueStore = create<ReviewQueueStore.State & ReviewQueueStore.Actions>()(
  (set) => ({
    queue: undefined,
    setQueue: (queue) => set({ queue }),
    reset: () => set({ queue: undefined }),
  }),
)

/** Where `build` is in the queue it was opened from; undefined when it isn't in one. */
export function useReviewQueue(
  build: Omit<ReviewQueueStore.Build, 'title'>,
): useReviewQueue.Result | undefined {
  const queue = useReviewQueueStore((s) => s.queue)
  const at = queue?.builds.findIndex((b) => sameBuild(b, build)) ?? -1
  if (!queue || at < 0) return undefined
  return {
    at: at + 1,
    of: queue.builds.length,
    previous: queue.builds[at - 1],
    next: queue.builds[at + 1],
    from: queue.from,
  }
}

type Place = Omit<ReviewQueueStore.Build, 'title'>
const sameBuild = (a: Place, b: Place) =>
  a.number === b.number && a.project === b.project && a.workspace === b.workspace

export namespace ReviewQueueStore {
  export interface Build {
    /** Slugs. */
    workspace: string
    project: string
    number: number
    title?: string | null | undefined
  }
  export interface Queue {
    builds: readonly Build[]
    /** The Reviews page it came from, as its address (`/workspaces/acme/reviews?tab=for-you`). */
    from: string
  }
  export interface State {
    queue: Queue | undefined
  }
  export interface Actions {
    setQueue: (queue: Queue | undefined) => void
    reset: () => void
  }
}

export namespace useReviewQueue {
  export interface Result {
    /** From 1. */
    at: number
    of: number
    previous: ReviewQueueStore.Build | undefined
    next: ReviewQueueStore.Build | undefined
    from: string
  }
}
