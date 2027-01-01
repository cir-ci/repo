import type { Build } from '@circi/api'
import { Button, CancelIcon, Kbd, TaskDoneIcon, Tooltip } from '@circi/ui'
import { useState } from 'react'

import { isActive, useReviewSnapshots } from '#features/builds/api/index.ts'
import { useRejectReasonRequired } from '#features/projects/api/index.ts'
import { authClient } from '#lib/auth-client.ts'
import { useActionTarget } from '#lib/use-action-target.ts'

import { shotDecision } from './diff-status.ts'
import { RejectDialog } from './RejectDialog.tsx'
import { isReviewable, needsDecision, undecidedNames, unreadableCount } from './review-model.ts'

/** What the review screen can do about decisions, shared by the buttons and the a / ⇧A / r keys. */
export interface ReviewControls {
  /** Only the decision that isn't already in force on the current snapshot is offered. */
  canApprove: boolean
  canReject: boolean
  /** Some changed snapshot has no decision yet. */
  canApproveAll: boolean
  /** How many changed screenshots have no decision yet: what Approve all decides. */
  undecidedCount: number
  /** The rejection the dialog sent has no answer yet. */
  rejectPending: boolean
  error: Error | null
  rejecting: boolean
  /** The project asks for a reason when someone rejects. */
  reasonRequired: boolean
  /** Approves the current snapshot. */
  approve: () => void
  /** Approves every changed snapshot that has no decision yet. */
  approveAll: () => void
  /** Rejecting asks first: it holds back the merge. */
  askReject: () => void
  cancelReject: () => void
  /** Rejects the snapshot the dialog asked about with the reason it collected. */
  confirmReject: (reason: string) => void
  /** A snapshot's own decisions, for its row's right-click menu (it needn't be the selected one). */
  canApproveFor: (d: Build.DiffItem) => boolean
  canRejectFor: (d: Build.DiffItem) => boolean
  approveFor: (d: Build.DiffItem) => void
  askRejectFor: (d: Build.DiffItem) => void
  /** The snapshot the reject dialog is asking about; undefined while it is closed. */
  rejectName: string | undefined
  /** The `key` of the buttons about the selected screenshot. */
  handovers: number
}

/**
 * The decisions on the snapshots of a finished build with changes: the current one (A, R) or
 * every undecided one (⇧A). The build's status follows from them. Each decision acts at once, also
 * while earlier ones have no answer yet, and its toast has Undo (the server takes it back unless
 * something newer changed the same thing); rejecting asks for a reason first when the project
 * requires one.
 */
export function useReviewControls(
  data: Build.Detail,
  selected: Build.DiffItem | undefined,
  /** `useTrackedSelection`'s: the buttons go with the screenshot they were drawn for. */
  handovers: number,
  /** Called as the current snapshot is approved, before the answer (not for Approve all or a rejection). */
  onApproved?: (approved: Build.DiffItem) => void,
): ReviewControls {
  const { build, project } = data
  const { data: session } = authClient.useSession()
  const review = useReviewSnapshots(
    project.workspaceSlug,
    project.slug,
    build.number,
    session ? { id: session.user.id, name: session.user.name } : null,
  )
  const reasonRequired = useRejectReasonRequired(project.workspaceSlug, project.slug)
  const [rejectPending, setRejectPending] = useState(false)
  // The dialog is about the screenshot it was opened for, whatever is selected since. By name, and
  // held while the build is compared again: a re-run gives each comparison a new ID.
  const rejecting = useActionTarget(data.diffs, (d) => d.name, isActive(build.status))
  const reviewable = isReviewable(build)
  const decisionOf = (d: Build.DiffItem | undefined) =>
    d && needsDecision(d) ? shotDecision(d, build.reviewStatus) : undefined
  const canApproveFor = (d: Build.DiffItem) => {
    const current = decisionOf(d)
    return reviewable && current !== undefined && current !== 'approved'
  }
  const canRejectFor = (d: Build.DiffItem) => {
    const current = decisionOf(d)
    return reviewable && current !== undefined && current !== 'rejected'
  }
  const canApprove = selected !== undefined && canApproveFor(selected)
  const canReject = selected !== undefined && canRejectFor(selected)
  const undecided = reviewable ? undecidedNames(data.diffs, build.reviewStatus) : []
  const canApproveAll = undecided.length > 0

  const approveOne = (d: Build.DiffItem) => {
    // Moving on doesn't wait for the answer: a late one would pull back a reviewer who has.
    if (d.id === selected?.id) onApproved?.(d)
    void review.run({
      snapshotNames: [d.name],
      decision: 'approved',
      message: `Approved ${d.name}`,
    })
  }
  return {
    canApprove,
    canReject,
    canApproveAll,
    undecidedCount: undecided.length,
    canApproveFor,
    canRejectFor,
    handovers,
    rejectName: rejecting.target?.name,
    approveFor: (d) => {
      if (canApproveFor(d)) approveOne(d)
    },
    askRejectFor: (d) => {
      if (canRejectFor(d)) rejecting.openFor(d)
    },
    rejectPending,
    error: review.error,
    rejecting: rejecting.target !== undefined,
    reasonRequired,
    approve: () => {
      if (canApprove && selected) approveOne(selected)
    },
    approveAll: () => {
      if (canApproveAll) {
        // Screenshots the server couldn't read are never approved; the toast says they were skipped.
        const skipped = unreadableCount(data.diffs)
        void review.run({
          snapshotNames: undecided,
          decision: 'approved',
          message: `Approved ${undecided.length} ${undecided.length === 1 ? 'screenshot' : 'screenshots'}${skipped > 0 ? `; ${skipped} couldn't be read` : ''}`,
        })
      }
    },
    askReject: () => {
      if (canReject && selected) rejecting.openFor(selected)
    },
    cancelReject: rejecting.close,
    confirmReject: (reason) => {
      const name = rejecting.target?.name
      if (!name || rejectPending) return
      // The dialog waits for its own answer only: an earlier approval's never closes it.
      setRejectPending(true)
      void review
        .run({
          snapshotNames: [name],
          decision: 'rejected',
          message: `Rejected ${name}`,
          ...(reason ? { reason } : {}),
        })
        .then((made) => {
          setRejectPending(false)
          // Refused: the dialog stays with the reason that was typed, to try again.
          if (made) rejecting.close()
        })
    },
  }
}

/**
 * The confirmation for Reject, for every button, key and menu that asks. Rendered once by the page,
 * whatever the build's state: the reason being typed stays while the build is compared again.
 */
export function ReviewRejectDialog({ review }: { review: ReviewControls }) {
  return (
    <RejectDialog
      open={review.rejecting}
      subject={review.rejectName ?? 'this screenshot'}
      pending={review.rejectPending}
      reasonRequired={review.reasonRequired}
      onCancel={review.cancelReject}
      onReject={review.confirmReject}
    />
  )
}

/** Reject, Approve and Approve all, each with its key in a tooltip. */
export function ReviewActions({ review }: ReviewActions.Props) {
  return (
    <>
      {review.canReject ? (
        <Tooltip
          key={`reject-${review.handovers}`}
          content={
            <>
              Reject this screenshot <Kbd>r</Kbd>
            </>
          }
        >
          <Button
            variant="danger"
            aria-label="Reject this screenshot"
            leading={<CancelIcon />}
            onClick={review.askReject}
          >
            Reject
          </Button>
        </Tooltip>
      ) : null}
      {review.canApprove ? (
        <Tooltip
          key={`approve-${review.handovers}`}
          content={
            <>
              Approve this screenshot; on the default branch it becomes the baseline <Kbd>a</Kbd>
            </>
          }
        >
          <Button
            aria-label="Approve this screenshot"
            leading={<TaskDoneIcon />}
            onClick={review.approve}
          >
            Approve
          </Button>
        </Tooltip>
      ) : null}
      {review.canApproveAll ? (
        <Tooltip content="Approve every screenshot in this build that has no decision yet">
          <Button
            variant="primary"
            // The name starts with the visible text (WCAG 2.5.3): "Approve all 3" or "Approve all".
            aria-label={
              review.undecidedCount > 1
                ? `Approve all ${review.undecidedCount} screenshots without a decision`
                : 'Approve all screenshots without a decision'
            }
            leading={<TaskDoneIcon />}
            onClick={review.approveAll}
          >
            {review.undecidedCount > 1 ? `Approve all ${review.undecidedCount}` : 'Approve all'}{' '}
            <Kbd>⇧A</Kbd>
          </Button>
        </Tooltip>
      ) : null}
    </>
  )
}

export namespace ReviewActions {
  export interface Props {
    review: ReviewControls
  }
}
