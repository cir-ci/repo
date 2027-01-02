import type { Review } from '@circi/api'
import type { Menu } from '@circi/ui'
import { useNavigate, useRouter } from '@tanstack/react-router'

import { copyLinkItem, menuEntries, openInNewTabItem, snoozeItems } from '#lib/row-menu.ts'
import type { SnoozeChoice } from '#lib/snooze.ts'

import {
  firstName,
  isProcessing,
  isWaitingOnOther,
  useApproveRequest,
  useDismissRequest,
  useNudgeRequest,
  useRequestReview,
  useSnoozeRequest,
  useUnsnoozeRequest,
} from './api.ts'
import { useNudgedStore } from './nudged-store.ts'

/** The build a request is about: where its review happens. */
export const reviewLink = (r: Review.Request, shot?: string) => ({
  to: '/$workspace/$project/builds/$number' as const,
  params: {
    workspace: r.workspace.slug,
    project: r.project.slug,
    number: String(r.build.number),
  },
  ...(shot ? { search: { shot } } : {}),
})

/** Compared, and without a decision: what the brief's Approve button is for. */
export const waitsForReview = (build: Review.Request['build']): boolean =>
  build.reviewStatus === 'pending' && build.status === 'complete'

/**
 * What can be done with a review request, for the page and for the next design's drawer. Approving,
 * snoozing and dismissing act at once (`leave` first: the next one is selected in the same step)
 * and the toast offers Undo where the server takes them back.
 */
export function useReviewActions({
  userId,
  leave,
  onOpen,
  onlyWaiting = false,
}: useReviewActions.Options): useReviewActions.Result {
  const navigate = useNavigate()
  const router = useRouter()
  const approveIt = useApproveRequest()
  const snoozeIt = useSnoozeRequest()
  const unsnoozeIt = useUnsnoozeRequest()
  const dismissIt = useDismissRequest()
  const requestReview = useRequestReview()
  const nudgeIt = useNudgeRequest()
  const { nudged, addNudged } = useNudgedStore()

  const open = (r: Review.Request) => {
    onOpen?.(r)
    void navigate(reviewLink(r))
  }
  const approve = (request: Review.Request) => {
    leave(request)
    void approveIt.run({ request })
  }
  const snooze = (request: Review.Request, choice: SnoozeChoice) => {
    leave(request)
    void snoozeIt.run({ request, choice })
  }
  const unsnooze = (request: Review.Request) => {
    leave(request)
    void unsnoozeIt.run({ request })
  }
  const dismiss = (request: Review.Request) => {
    leave(request)
    void dismissIt.run({ request })
  }
  const nudge = (r: Review.Request) =>
    void nudgeIt.run(r).then((made) => {
      if (made) addNudged(r.id)
    })

  /** Whether this person can decide on it from `tab`: not their own ask, and compared already. */
  const canApprove = (r: Review.Request, tab: Review.Tab) =>
    !isWaitingOnOther(r, userId) &&
    tab !== 'created' &&
    tab !== 'reviewed' &&
    !isProcessing(r.build) &&
    (!onlyWaiting || waitsForReview(r.build))

  /** A row's right-click menu: the page's buttons and keys, for that request. */
  const menu = (r: Review.Request, tab: Review.Tab) => {
    const href = router.buildLocation(reviewLink(r)).href
    return menuEntries([
      { label: 'Open review', onSelect: () => open(r) },
      openInNewTabItem(href),
      copyLinkItem(href),
      canApprove(r, tab) && { label: 'Approve', onSelect: () => approve(r) },
      ...(tab === 'for-you' ? snoozeItems(true, (choice) => snooze(r, choice)) : []),
      tab === 'snoozed' && { label: 'Unsnooze', onSelect: () => unsnooze(r) },
      isWaitingOnOther(r, userId) &&
        !nudged.has(r.id) && {
          label: `Nudge ${firstName(r.reviewer.name)}`,
          onSelect: () => nudge(r),
        },
    ])
  }

  return {
    open,
    approve,
    snooze,
    unsnooze,
    dismiss,
    nudge,
    nudging: nudgeIt.pending,
    nudged,
    requestReview: (request, reviewer) => void requestReview.run({ request, reviewer }),
    canApprove,
    menu,
    error:
      [approveIt, snoozeIt, unsnoozeIt, dismissIt, requestReview, nudgeIt].find((m) => m.error)
        ?.error ?? null,
  }
}

export namespace useReviewActions {
  export interface Options {
    /** Approving is only for a build without a decision, as the new design's brief has its button. */
    onlyWaiting?: boolean
    /** The signed-in person. */
    userId: string | undefined
    /** The request is about to leave the list. */
    leave: (r: Review.Request) => void
    /** Its review is about to be opened. */
    onOpen?: (r: Review.Request) => void
  }
  type Act = (r: Review.Request) => void
  export type Entries = Menu.Entry[]
  export interface Result {
    open: Act
    approve: Act
    snooze: (r: Review.Request, choice: SnoozeChoice) => void
    unsnooze: Act
    dismiss: Act
    nudge: Act
    nudging: boolean
    /** The requests nudged since the page opened (the server allows it once a day). */
    nudged: ReadonlySet<string>
    requestReview: (r: Review.Request, reviewer: { id: string; name: string }) => void
    canApprove: (r: Review.Request, tab: Review.Tab) => boolean
    menu: (r: Review.Request, tab: Review.Tab) => Menu.Entry[]
    error: Error | null
  }
}
