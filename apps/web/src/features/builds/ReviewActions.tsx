import type { Build } from '@circi/api'
import { Button, CancelIcon, Kbd, TaskDoneIcon, Tooltip } from '@circi/ui'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import {
  buildQuery,
  decidedMessage,
  isActive,
  seenShots,
  type SnapshotDecision,
  useReviewSnapshots,
} from '#features/builds/api/index.ts'
import { useRejectReasonRequired } from '#features/projects/api/index.ts'
import { authClient } from '#lib/auth-client.ts'
import {
  type FailedDecisionsStore,
  useFailedDecisionsStore,
} from '#lib/stores/failed-decisions-store.ts'
import { useShownBuildStore } from '#lib/stores/shown-build-store.ts'
import { toast } from '#lib/toast.ts'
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
  /** The names Approve all decides. */
  undecided: readonly string[]
  /**
   * Approves the ones of `names` that still have no decision (what a confirmation listed), as they
   * were in `shots` when it asked.
   */
  approveNames: (names: readonly string[], shots?: readonly Build.DiffItem[]) => void
  /** Like `confirmReject`, without waiting for the answer: a refusal is in `failed`, with its reason. */
  rejectNow: (reason: string) => void
  /** Decisions that weren't saved, to try again or let go. */
  failed: readonly FailedDecisionsStore.Failed[]
  /**
   * Sends them again, after asking the server for the build as it is now: only for the screenshots
   * that are still as they were. The others are in `changedSince`, to be decided again.
   */
  retry: () => void
  /** The build is being asked for, before anything is sent again. */
  retrying: boolean
  /** Of the failed ones, the screenshots that somebody decided, or that were compared again, since. */
  changedSince: readonly ChangedSince[]
  /** Forgets what failed: about these screenshots, or all of it. */
  dismissFailed: (names?: readonly string[]) => void
  /** What was typed for that snapshot before, when the rejection was left out. */
  keptReason: string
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
  /** Called as the current snapshot is approved (or rejected with `rejectNow`), before the answer. */
  onDecided?: (decided: Build.DiffItem) => void,
  /** Called once the person took back a decision on one snapshot. */
  onUndone?: (name: string) => void,
  /** Called with the reason of a rejection that `rejectNow` sent and the server left out. */
  onReasonKept?: (name: string, reason: string) => void,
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
  const queryClient = useQueryClient()
  const home = `${project.workspaceSlug}/${project.slug}/${build.number}`
  const everyFailed = useFailedDecisionsStore((s) => s.failed)
  const failed = everyFailed.filter((f) => f.build === home)
  const [retrying, setRetrying] = useState(false)
  // The dialog is about the screenshot it was opened for, whatever is selected since. By name, and
  // held while the build is compared again: a re-run gives each comparison a new ID.
  const rejecting = useActionTarget(data.diffs, (d) => d.name, isActive(build.status))
  // And as it was then: what arrives under the dialog isn't what the person decides on.
  const [asked, setAsked] = useState<Build.DiffItem>()
  const openReject = (d: Build.DiffItem) => {
    setAsked(d)
    rejecting.openFor(d)
  }
  const [keptReasons, setKeptReasons] = useState<Readonly<Record<string, string>>>({})
  // The command menu decides on what is on screen.
  useEffect(() => {
    const shown = { detail: data, shot: selected }
    useShownBuildStore.setState({ shown })
    return () => useShownBuildStore.setState((s) => (s.shown === shown ? { shown: undefined } : s))
  }, [data, selected])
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

  /** Sends a decision; refused, it is kept for `retry`. A newer one on the same snapshots replaces it. */
  const send = async (
    decision: Omit<SnapshotDecision, 'seen'>,
    /** The screenshots as the person knows them. */
    shots: readonly Build.DiffItem[] = data.diffs,
  ) => {
    const names = decision.snapshotNames
    const [name] = names
    const one = names.length === 1 && name !== undefined
    const sent = {
      ...decision,
      seen: seenShots(shots, names),
      ...(one && onUndone ? { undone: () => onUndone(name) } : {}),
    }
    const now = Object.fromEntries(names.map((n) => [n, stateNow(shots, n)]))
    const begun = useFailedDecisionsStore.getState().begin(home, now)
    const saved = await review.run(sent)
    useFailedDecisionsStore
      .getState()
      .end(
        { build: home, names, decision: decision.decision, reason: decision.reason },
        begun,
        saved,
      )
  }
  const retry = async () => {
    if (retrying) return
    setRetrying(true)
    try {
      const now = await queryClient.fetchQuery({
        ...buildQuery(project.workspaceSlug, project.slug, build.number),
        staleTime: 0,
      })
      // Read after the answer: one that was decided again meanwhile has left the list.
      for (const f of useFailedDecisionsStore
        .getState()
        .failed.filter((entry) => entry.build === home)) {
        const names = f.names.filter((n) => stateNow(now.diffs, n) === f.before[n])
        if (names.length === 0) continue
        const again = {
          snapshotNames: names,
          decision: f.decision,
          message: decidedMessage(f.decision, names),
          ...(f.reason ? { reason: f.reason } : {}),
        }
        // As the answer has them, which is as they were when it was decided.
        void send(again, now.diffs)
      }
    } catch (error) {
      toast.failed('try again', error)
    } finally {
      setRetrying(false)
    }
  }
  const approveMany = (names: string[], shots?: readonly Build.DiffItem[]) => {
    if (names.length === 0) return
    // Screenshots the server couldn't read are never approved; the toast says they were skipped.
    const skipped = unreadableCount(data.diffs)
    void send(
      {
        snapshotNames: names,
        decision: 'approved',
        message: `Approved ${names.length} ${names.length === 1 ? 'screenshot' : 'screenshots'}${skipped > 0 ? `; ${skipped} couldn't be read` : ''}`,
        ...(skipped > 0 ? { leftOut: true } : {}),
      },
      shots,
    )
  }
  const approveOne = (d: Build.DiffItem) => {
    // Moving on doesn't wait for the answer: a late one would pull back a reviewer who has.
    if (d.id === selected?.id) onDecided?.(d)
    void send(
      {
        snapshotNames: [d.name],
        decision: 'approved',
        message: `Approved ${d.name}`,
      },
      [d],
    )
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
    keptReason: keptReasons[rejecting.target?.name ?? ''] ?? '',
    approveFor: (d) => {
      if (canApproveFor(d)) approveOne(d)
    },
    askRejectFor: (d) => {
      if (canRejectFor(d)) openReject(d)
    },
    rejectPending,
    error: review.error,
    rejecting: rejecting.target !== undefined,
    reasonRequired,
    approve: () => {
      if (canApprove && selected) approveOne(selected)
    },
    approveAll: () => approveMany(undecided),
    undecided,
    approveNames: (names, shots) =>
      approveMany(
        undecided.filter((name) => names.includes(name)),
        shots,
      ),
    rejectNow: (reason) => {
      const target = rejecting.target
      if (!target || !asked || !reviewable) return
      rejecting.close()
      if (target.id === selected?.id) onDecided?.(target)
      void send(
        {
          snapshotNames: [target.name],
          decision: 'rejected',
          message: `Rejected ${target.name}`,
          ...(reason ? { reason } : {}),
          onLeftOut: () => onReasonKept?.(target.name, reason),
        },
        [asked],
      )
    },
    failed,
    retry: () => void retry(),
    retrying,
    changedSince: failed.flatMap((f) =>
      f.names.flatMap((name) => {
        const shot = data.diffs.find((d) => d.name === name)
        if (stateNow(data.diffs, name) === f.before[name]) return []
        return [{ name, decision: f.decision, what: whatChanged(shot, f.before[name]) }]
      }),
    ),
    dismissFailed: (names) =>
      useFailedDecisionsStore.getState().dismiss(home, names ?? failed.flatMap((f) => f.names)),
    askReject: () => {
      if (canReject && selected) openReject(selected)
    },
    cancelReject: rejecting.close,
    confirmReject: (reason) => {
      const name = rejecting.target?.name
      if (!name || !asked || rejectPending) return
      setKeptReasons((was) => ({ ...was, [name]: '' }))
      // The dialog waits for its own answer only: an earlier approval's never closes it.
      setRejectPending(true)
      void review
        .run({
          snapshotNames: [name],
          seen: seenShots([asked], [name]),
          onLeftOut: () => setKeptReasons((was) => ({ ...was, [name]: reason })),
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

/** A decision that wasn't saved, on a screenshot that is no longer what it was made on. */
export interface ChangedSince {
  name: string
  decision: 'approved' | 'rejected'
  /** "was rejected by Ada Lovelace". */
  what: string
}

/** What a screenshot is now, to tell a changed one: its comparison, and the decision in force. */
const stateNow = (diffs: readonly Build.DiffItem[], name: string): string => {
  const d = diffs.find((item) => item.name === name)
  if (!d) return 'gone'
  const { review } = d
  return JSON.stringify([
    [d.id, d.base?.sha256 ?? null, d.head?.sha256 ?? null],
    review ? [review.decision, review.reviewer?.id ?? null, review.at, review.reason] : null,
  ])
}

const whatChanged = (d: Build.DiffItem | undefined, before: string | undefined): string => {
  if (!d) return 'is no longer in this build'
  const compared = JSON.stringify([d.id, d.base?.sha256 ?? null, d.head?.sha256 ?? null])
  if (!before?.startsWith(`[${compared}`)) return 'was compared again'
  if (!d.review) return 'has no decision any more'
  const by = d.review.reviewer?.name
  return `was ${d.review.decision}${by ? ` by ${by}` : ''}`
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
      initialReason={review.keptReason}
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
