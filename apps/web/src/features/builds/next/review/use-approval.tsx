import type { Build } from '@circi/api'
import { ConfirmDialog } from '@circi/ui'
import { type ReactNode, useState } from 'react'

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
  const [blind, setBlind] = useState<{ key: string; name: string; baseline: boolean }>()
  const approveSeen = () => {
    if (!review.canApprove || !shot || !looked.arrived) return
    if (sight.sight === 'seen') {
      if (!looked.steady) return
      if (looked.hasBegun(shot)) review.approve()
      else {
        looked.goOn()
        toast('The change was out of view. Look at it, then approve.')
      }
    } else if (sight.sight === 'failed' || sight.sight === 'baseline-failed') {
      const unseenBaseline = sight.sight === 'baseline-failed' || shot.head === null
      setBlind({ key: seenKey(shot), name: shot.name, baseline: unseenBaseline })
    } else toast(NOT_YET[sight.sight])
  }
  const approveBlind = () => {
    // Only the comparison the question was about.
    const asked = data.diffs.find((d) => seenKey(d) === blind?.key)
    setBlind(undefined)
    if (asked) review.approveFor(asked)
    else toast(`Nothing approved: ${blind?.name ?? 'the screenshot'} changed since you were asked`)
  }
  const gated: ReviewControls = {
    ...review,
    approve: approveSeen,
    approveFor: (other) => {
      if (other === shot) approveSeen()
      else if (looked.hasSeen(other)) review.approveFor(other)
      else {
        show(other)
        toast(`Look at ${other.name} first, then approve it`)
      }
    },
  }
  const [confirming, setConfirming] = useState<{
    keys: Set<string>
    count: number
    unseen: number
    /** Of some, a part was on screen. */
    partly: boolean
  }>()
  const keysOf = () => {
    const undecided = new Set(review.undecided)
    return new Map(data.diffs.filter((d) => undecided.has(d.name)).map((d) => [seenKey(d), d]))
  }
  const approveAll = useStable(() => {
    const keys = keysOf()
    if (keys.size === 0) return
    const unseen = [...keys.values()].filter((d) => !looked.hasSeen(d))
    if (unseen.length > 0) {
      setConfirming({
        keys: new Set(keys.keys()),
        count: keys.size,
        unseen: unseen.length,
        partly: unseen.some(looked.hasBegun),
      })
      return
    }
    onAll()
    review.approveNames([...keys.values()].map((d) => d.name))
    focusStage()
  })
  const confirmAll = () => {
    // Only what the question was about: not a screenshot that changed, or came, since.
    const asked = [...keysOf()].flatMap(([key, d]) => (confirming?.keys.has(key) ? [d.name] : []))
    setConfirming(undefined)
    onAll()
    review.approveNames(asked)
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
          title={`Approve ${blind?.name ?? ''} without seeing it?`}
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
    approveAll: () => void
    /** The dialogs that ask. */
    questions: ReactNode
  }
}
