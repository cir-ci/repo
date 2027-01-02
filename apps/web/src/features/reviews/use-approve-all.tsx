import type { Build, Inbox, Review } from '@circi/api'
import { ConfirmDialog, type Menu } from '@circi/ui'
import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react'

import {
  buildQuery,
  decisionQueue,
  keptNote,
  leftOutNote,
  nothingDecided,
  savedNames,
  seenBuild,
  seenShots,
} from '#features/builds/api/index.ts'
import { withBuildDecision, withSnapshotDecisions } from '#features/builds/api/optimistic.ts'
import { buildHeading } from '#features/builds/build-title.ts'
import { isUnchanged, undecidedNames, unreadableCount } from '#features/builds/review-model.ts'
import { withBuildApproved } from '#features/inbox/optimistic.ts'
import { projectPath } from '#lib/api-paths.ts'
import { authClient } from '#lib/auth-client.ts'
import { OFFLINE, post } from '#lib/http.ts'
import { focusRow } from '#lib/list-keys.ts'
import { reviewChanged } from '#lib/live-keys.ts'
import { patchOf } from '#lib/optimistic.ts'
import { keys } from '#lib/query-keys.ts'
import { useSelectionStore } from '#lib/stores/selection-store.ts'
import { toast } from '#lib/toast.ts'
import { useChange } from '#lib/use-change.ts'

import { withRequestClosed } from './optimistic.ts'

/** A screenshot and what it was compared with: compared again, it is another one. */
const comparison = (d: Build.DiffItem): string =>
  JSON.stringify([d.name, d.base?.sha256 ?? null, d.head?.sha256 ?? null])

const screenshots = (n: number) => `${n} ${n === 1 ? 'screenshot' : 'screenshots'}`

/** What waits for a decision in the build as it is now: the comparison, and its screenshot's name. */
const waiting = (detail: Build.Detail): Map<string, string> => {
  const names = new Set(undecidedNames(detail.diffs, detail.build.reviewStatus))
  return new Map(detail.diffs.filter((d) => names.has(d.name)).map((d) => [comparison(d), d.name]))
}

/**
 * Approving a whole build from a brief, where nobody looked at its screenshots one by one: it asks
 * first, about the build as it is now, and approves exactly the screenshots it asked about. What
 * arrived or was compared again since stays undecided, and the toast says so. A build without changes
 * is approved as a build. The question goes when the person moves on to another item, and doesn't
 * wait for a connection.
 */
export function useApproveAll(): useApproveAll.Result {
  const queryClient = useQueryClient()
  const { data: session } = authClient.useSession()
  const me = session ? { id: session.user.id, name: session.user.name } : null
  const [asked, setAsked] = useState<Asked>()
  const [loading, setLoading] = useState(false)
  /** Only the last press, and nothing after Cancel. */
  const turn = useRef(0)
  /** What it is about, from the press until the answer, and the item on screen at the press. */
  const about = useRef<About>(undefined)
  /** What had the focus before the question. */
  const before = useRef<Element | null>(null)

  const approval = useChange({
    what: 'approve the screenshots',
    send: ({ target: { workspace, project, number }, names, asOf }: Approval) => {
      const build = (...path: string[]) =>
        projectPath(workspace, project, 'builds', number, ...path)
      if (names.length === 0) {
        const input: Build.ReviewInput = { state: 'approved', seen: seenBuild(asOf) }
        return post<Review.Decided>(build('review'), input)
      }
      const input: Build.SnapshotReviewInput = {
        snapshotNames: names,
        decision: 'approved',
        seen: seenShots(asOf.diffs, names),
      }
      return post<Review.Decided>(build('snapshots', 'review'), input)
    },
    patches: ({ target, names, left }) => [
      patchOf<Build.Detail>(keys.build(target.workspace, target.project, target.number), (d) =>
        names.length === 0
          ? withBuildDecision(d, 'approved')
          : withSnapshotDecisions(d, names, 'approved', null, me, new Date()),
      ),
      // With some left the build still waits for its review.
      ...(left > 0
        ? []
        : [
            patchOf<Inbox.List>(keys.inbox(), (list) => withBuildApproved(list, target)),
            patchOf<Review.List>(keys.reviews(), (list) =>
              target.requestId ? withRequestClosed(list, target.requestId) : list,
            ),
          ]),
    ],
    refresh: ({ target }) => [
      ...reviewChanged(target.workspace, target.project, target.number),
      keys.projects(),
    ],
    said: (answer, { target, names, left: waited }) => {
      const { leftOut = [] } = answer
      const saved = savedNames(names, answer)
      if (leftOut.length > 0 && saved.length === 0) {
        return { message: nothingDecided('approved', leftOut, target.number) }
      }
      const left = waited + leftOut.filter((l) => !l.decision).length
      return {
        message: `Approved ${names.length === 0 ? '' : `${screenshots(saved.length)} of `}build #${target.number}${leftOutNote(answer)}${
          left > 0 ? `. ${screenshots(left)} still ${left === 1 ? 'needs' : 'need'} a decision` : ''
        }${keptNote(answer)}`,
        undo: answer.undo,
        scope: { workspace: target.workspace, project: target.project },
      }
    },
    queue: ({ target }) => decisionQueue(target.workspace, target.project),
  })

  const now = (target: useApproveAll.Target) =>
    queryClient.fetchQuery({
      ...buildQuery(target.workspace, target.project, target.number),
      staleTime: 0,
    })
  const close = useCallback(() => {
    turn.current += 1
    about.current = undefined
    setAsked(undefined)
    setLoading(false)
  }, [])
  const cancel = () => {
    const back = before.current
    close()
    const hand = () => {
      if (document.querySelector('[role="alertdialog"]')) requestAnimationFrame(hand)
      else if (document.activeElement === document.body) {
        if (back instanceof HTMLElement && back !== document.body && back.isConnected) back.focus()
        else {
          const { shown } = useSelectionStore.getState()
          if (shown !== undefined) focusRow(document.getElementById('content'), shown)
        }
      }
    }
    requestAnimationFrame(hand)
  }

  // Moved on: to another item before the question came, or its own item is gone from the screen.
  useEffect(
    () =>
      useSelectionStore.subscribe(({ shown }) => {
        const open = about.current
        if (!open || open.step === 'approving' || shown === open.shown) return
        if (open.step === 'loading' || open.shown === open.target.id) close()
      }),
    [close],
  )
  useEffect(() => {
    const onOffline = () => {
      const step = about.current?.step
      if (step === undefined || step === 'asked') return
      close()
      toast.failed(step === 'loading' ? 'load the build' : 'approve the build', new Error(OFFLINE))
    }
    window.addEventListener('offline', onOffline)
    return () => window.removeEventListener('offline', onOffline)
  }, [close])

  const ask = (target: useApproveAll.Target) => {
    close()
    if (!navigator.onLine) {
      toast.failed('load the build', new Error(OFFLINE))
      return
    }
    const mine = turn.current
    const { shown } = useSelectionStore.getState()
    about.current = { target, shown, step: 'loading' }
    now(target).then(
      (detail) => {
        if (mine !== turn.current) return
        const shots = new Set(waiting(detail).keys())
        if (shots.size > 0 || isUnchanged(detail)) {
          before.current = document.activeElement
          about.current = { target, shown, step: 'asked' }
          setAsked({ target, shots, detail })
          return
        }
        close()
        toast(`Build #${target.number} has no screenshot to approve. Open its review`)
      },
      (error: unknown) => {
        if (mine !== turn.current) return
        close()
        toast.failed('load the build', error)
      },
    )
  }

  const confirm = () => {
    if (!asked || loading) return
    const { target, shots, detail: askedAbout } = asked
    if (!navigator.onLine) {
      cancel()
      toast.failed('approve the build', new Error(OFFLINE))
      return
    }
    const mine = turn.current
    about.current = { target, shown: undefined, step: 'approving' }
    setLoading(true)
    now(target).then(
      (detail) => {
        if (mine !== turn.current) return
        const current = waiting(detail)
        const names = [...current].flatMap(([key, name]) => (shots.has(key) ? [name] : []))
        const left = current.size - names.length + unreadableCount(detail.diffs)
        close()
        if (shots.size === 0 && isUnchanged(detail) && current.size === 0) {
          target.leave()
          void approval.run({ target, names, left: 0, asOf: askedAbout })
          return
        }
        if (names.length === 0) {
          toast(`Nothing approved: build #${target.number} changed since you were asked`)
          return
        }
        if (left === 0) target.leave()
        void approval.run({ target, names, left, asOf: askedAbout })
      },
      (error: unknown) => {
        if (mine !== turn.current) return
        close()
        toast.failed('approve the screenshots', error)
      },
    )
  }

  const count = asked?.shots.size ?? 0
  return {
    ask,
    question: (
      <ConfirmDialog
        open={asked !== undefined}
        onOpenChange={(open) => {
          if (!open) cancel()
        }}
        title={
          asked && count === 0
            ? `Approve build #${asked.target.number}?`
            : count === 1
              ? 'Approve 1 screenshot?'
              : `Approve all ${count} screenshots?`
        }
        description={`${asked ? buildHeading(asked.target.number, asked.target.title) : ''}. ${
          count === 0
            ? 'It has no changed screenshots.'
            : `The full ${count === 1 ? 'comparison is' : 'comparisons are'} in the review.`
        }`}
        confirmLabel={count <= 1 ? 'Approve' : 'Approve all'}
        confirmVariant="primary"
        loading={loading}
        onConfirm={confirm}
      />
    ),
  }
}

/** A row's menu whose Approve asks first. */
export const askingMenu = (entries: Menu.Entry[], approve: () => void): Menu.Entry[] =>
  entries.map((entry) =>
    'label' in entry && (entry.label === 'Approve' || entry.label === 'Approve all')
      ? { label: entry.label, onSelect: approve }
      : entry,
  )

interface Asked {
  target: useApproveAll.Target
  /** The comparisons the question counted; none for a build without changes. */
  shots: ReadonlySet<string>
  /** The build it is about, as it was then. */
  detail: Build.Detail
}

interface About {
  target: useApproveAll.Target
  shown: string | undefined
  step: 'loading' | 'asked' | 'approving'
}

interface Approval {
  target: useApproveAll.Target
  /** None: the build itself, which has no changes. */
  names: string[]
  /** How many still wait for a decision. */
  left: number
  /** The build as the question was about it: only what is still so is approved. */
  asOf: Build.Detail
}

export namespace useApproveAll {
  export interface Target {
    /** The item in the list. */
    id: string
    workspace: string
    project: string
    number: number
    title: string | null
    /** The review request it answers. */
    requestId?: string
    /** The build's item is about to leave the list. */
    leave: () => void
  }
  export interface Result {
    ask: (target: Target) => void
    /** The dialog; render it once. */
    question: ReactNode
  }
}
