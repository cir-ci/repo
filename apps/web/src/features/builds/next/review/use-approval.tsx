import type { Build } from '@circi/api'
import { ConfirmDialog } from '@circi/ui'
import { type ReactNode, useState } from 'react'

import { isReviewable, needsDecision } from '#features/builds/review-model.ts'
import type { ReviewControls } from '#features/builds/ReviewActions.tsx'
import { toast } from '#lib/toast.ts'
import { useStable } from '#lib/use-stable.ts'

import { seenKey } from './stage-model.ts'
import type { useLooked } from './use-looked.ts'
import { NOT_YET, type useSight } from './use-sight.ts'

/**
 * Approving, only of what the person saw. One screenshot is approved while it is in sight and once
 * something that changed in it was on screen; if its image can't be loaded, after a question that
 * names it. Approve all asks about every one whose changes weren't all on screen. Both go by the same
 * rule (`sightOf`, `useLooked`). Rejecting doesn't need the image.
 *
 * An approval just after the screenshot changed was meant for the one before it, and is dropped.
 * Rejecting only opens its form, which names the screenshot and sends nothing by itself, so it never
 * waits: if it did, the reason typed next would act as shortcuts.
 */
export function useApproval({
  data,
  shot,
  review,
  sight,
  looked,
  show,
  onAll,
  focusStage,
}: useApproval.Options): useApproval.Result {
  const [blind, setBlind] = useState<{ shot: Build.DiffItem; baseline: boolean }>()
  /** Says why a menu's command does nothing, if it can't be done on the screenshot as it is now. */
  const refused = (name: string, decision: 'approved' | 'rejected'): boolean => {
    const now = data.diffs.find((d) => d.name === name)
    if (now && (decision === 'approved' ? review.canApproveFor(now) : review.canRejectFor(now)))
      return false
    let why = `${name} is already ${decision}`
    if (!now) why = `${name} is no longer in this build`
    else if (!needsDecision(now)) why = `${name} has no change to decide on`
    else if (!isReviewable(data.build)) why = `build #${data.build.number} can't be reviewed now`
    toast(`Nothing ${decision}: ${why}`)
    return true
  }
  /** `as`: the screenshot on the stage as the person knew it, when a menu was open meanwhile. */
  const approveSeen = (as?: Build.DiffItem) => {
    if (!review.canApprove || !shot) return
    if (!looked.arrived || (sight.sight === 'seen' && !looked.steady)) {
      // A key pressed twice is ignored; a command that was chosen is answered.
      if (as) toast(`Look at ${as.name} first, then approve it`)
      return
    }
    if (sight.sight === 'seen') {
      if (looked.hasBegun(shot)) review.approveFor(as ?? shot)
      else {
        looked.goOn()
        toast('The change was out of view. Look at it, then approve.')
      }
    } else if (sight.sight === 'failed' || sight.sight === 'baseline-failed') {
      const unseenBaseline = sight.sight === 'baseline-failed' || shot.head === null
      setBlind({ shot: as ?? shot, baseline: unseenBaseline })
    } else toast(NOT_YET[sight.sight])
  }
  const approveBlind = () => {
    // Only the comparison the question was about.
    const same = blind && data.diffs.some((d) => seenKey(d) === seenKey(blind.shot))
    setBlind(undefined)
    if (same) review.approveFor(blind.shot)
    else
      toast(
        `Nothing approved: ${blind?.shot.name ?? 'the screenshot'} changed since you were asked`,
      )
  }
  const gated: ReviewControls = {
    ...review,
    approve: () => approveSeen(),
    askRejectFor: (other) => {
      if (!refused(other.name, 'rejected')) review.askRejectFor(other)
    },
    approveFor: (other) => {
      if (refused(other.name, 'approved')) return
      if (other.name === shot?.name) approveSeen(other)
      else if (looked.hasSeen(other)) review.approveFor(other)
      else {
        show(other)
        toast(`Look at ${other.name} first, then approve it`)
      }
    },
  }
  const [confirming, setConfirming] = useState<{
    /** As they were when it asked. */
    shots: Map<string, Build.DiffItem>
    count: number
    unseen: number
    /** Of some, a part was on screen. */
    partly: boolean
  }>()
  const keysOf = (diffs: readonly Build.DiffItem[] = data.diffs) => {
    const undecided = new Set(review.undecided)
    return new Map(diffs.filter((d) => undecided.has(d.name)).map((d) => [seenKey(d), d]))
  }
  const approveAll = useStable((diffs?: readonly Build.DiffItem[]) => {
    const keys = keysOf(diffs)
    if (keys.size === 0) {
      if (diffs)
        toast(`Nothing approved: build #${data.build.number} has no changes left to decide on`)
      return
    }
    const unseen = [...keys.values()].filter((d) => !looked.hasSeen(d))
    if (unseen.length > 0) {
      setConfirming({
        shots: keys,
        count: keys.size,
        unseen: unseen.length,
        partly: unseen.some(looked.hasBegun),
      })
      return
    }
    onAll()
    const shots = [...keys.values()]
    review.approveNames(
      shots.map((d) => d.name),
      shots,
    )
    focusStage()
  })
  const confirmAll = () => {
    // Only what the question was about: not a screenshot that changed, or came, since.
    const asked = [...keysOf()].flatMap(([key, d]) => (confirming?.shots.has(key) ? [d.name] : []))
    setConfirming(undefined)
    if (asked.length === 0) {
      toast('Nothing approved: the screenshots changed since you were asked')
      return
    }
    onAll()
    review.approveNames(asked, [...(confirming?.shots.values() ?? [])])
    focusStage()
  }

  return {
    gated,
    approveAll,
    questions: (
      <>
        <ConfirmDialog
          open={confirming !== undefined}
          onOpenChange={(open) => {
            if (!open) setConfirming(undefined)
          }}
          title={`Approve all ${confirming?.count ?? 0} screenshots?`}
          description={
            confirming?.partly
              ? `You haven't seen every change in ${confirming.unseen} of them yet.`
              : `You haven't looked at ${confirming?.unseen ?? 0} of them yet.`
          }
          confirmLabel="Approve all"
          confirmVariant="primary"
          onConfirm={confirmAll}
        />
        <ConfirmDialog
          open={blind !== undefined}
          onOpenChange={(open) => {
            if (!open) setBlind(undefined)
          }}
          title={`Approve ${blind?.shot.name ?? ''} without seeing it?`}
          description={
            blind?.baseline
              ? "Its baseline couldn't be loaded, so nobody can compare them."
              : "This build's image couldn't be loaded."
          }
          confirmLabel="Approve anyway"
          onConfirm={approveBlind}
        />
      </>
    ),
  }
}

export namespace useApproval {
  export interface Options {
    data: Build.Detail
    /** The screenshot on the stage. */
    shot: Build.DiffItem | undefined
    review: ReviewControls
    sight: useSight.Result
    looked: useLooked.Result
    show: (shot: Build.DiffItem) => void
    /** Everything left is being approved. */
    onAll: () => void
    focusStage: () => void
  }
  export interface Result {
    /** The review's controls, whose Approve looks first. */
    gated: ReviewControls
    /** With `diffs`, as the person knew them when a menu opened. */
    approveAll: (diffs?: readonly Build.DiffItem[]) => void
    /** The dialogs that ask. */
    questions: ReactNode
  }
}
