import type { Build, Flaky, Review, ReviewState } from '@circi/api'
import { useDesign } from '@circi/ui'
import { queryOptions } from '@tanstack/react-query'

import { withSnapshotDecisions } from '#features/builds/api/optimistic.ts'
import { projectPath } from '#lib/api-paths.ts'
import { signedFileQuery } from '#lib/file-signatures.ts'
import { getJson, post } from '#lib/http.ts'
import { reviewChanged } from '#lib/live-keys.ts'
import { livePoll } from '#lib/live.ts'
import { patchOf } from '#lib/optimistic.ts'
import { keys } from '#lib/query-keys.ts'
import { type Change, useChange } from '#lib/use-change.ts'

import { decidedMessage, leftOutNote, nothingDecided, savedNames } from './seen.ts'

export {
  decidedMessage,
  leftOutNote,
  nothingDecided,
  savedNames,
  seenBuild,
  seenShots,
} from './seen.ts'

/** Builds still being uploaded or processed; their pages poll until they finish. */
export const isActive = (status: string) =>
  status === 'pending' || status === 'uploading' || status === 'processing'

export const buildQuery = (workspace: string, project: string, number: number) =>
  queryOptions({
    queryKey: keys.build(workspace, project, number),
    queryFn: () => getJson<Build.Detail>(projectPath(workspace, project, 'builds', number)),
    refetchInterval: (q) =>
      q.state.data && isActive(q.state.data.build.status) ? livePoll(2_000) : false,
  })

/**
 * The screenshots that keep changing on the default branch, so the review list can set them
 * aside. Same key and shape as the project page's, so the two share a cache entry.
 */
export const flakyQuery = (workspace: string, project: string) =>
  queryOptions({
    queryKey: keys.flaky(workspace, project),
    queryFn: () => getJson<Flaky.Report>(projectPath(workspace, project, 'flaky')),
  })

/** A file's address without a signature: it works only while signed in (also what goes into links outside the dashboard). */
export const filePath = (sha256: string) => `/api/files/${sha256}`

/** A file's address for the dashboard's own pages: signed when the server sent a signature for it. */
export const fileUrl = (sha256: string) => `${filePath(sha256)}${signedFileQuery(sha256)}`

/** A decision on some snapshots of a build; rejecting carries the reason the author will read. */
export interface SnapshotDecision {
  snapshotNames: string[]
  /** Each of them as it was on screen: one that isn't so any more is left as it is. */
  seen: Build.SeenSnapshot[]
  decision: ReviewState
  reason?: string
  /** What the toast says once it is saved ("Approved home"). */
  message: string
  /** The message also says what was left out. */
  leftOut?: boolean
  /** Called once the person took it back. */
  undone?: () => void
  /** Called with the names the server left as they were, if any. */
  onLeftOut?: (names: string[]) => void
}

const NOTHING = 'Nothing to change'

/** The queue of one project's decisions: they reach the server in the order they were made. */
export const decisionQueue = (workspace: string, project: string) =>
  `review:${workspace}/${project}`

/**
 * The end of a toast about a decision that builds of the default branch had taken over: they keep
 * it, because the change is already merged. Empty when there are none.
 */
export function keptNote({ keptOnDefaultBranch: kept = [] }: Review.Decided): string {
  if (kept.length === 0) return ''
  if (kept.length === 1) return `. Build #${kept[0]} on the default branch stays as it is`
  const builds = kept.length === 2 ? `Builds #${kept[0]} and #${kept[1]}` : `${kept.length} builds`
  return `. ${builds} on the default branch stay as they are`
}

/**
 * Approve or reject snapshots of a build. The page shows the decision at once, and so the build's
 * own status, which follows from all of them; a refusal puts the screenshots back. Decisions can
 * be made faster than the server answers: they queue, and each has its own toast with Undo.
 */
export function useReviewSnapshots(
  workspace: string,
  project: string,
  number: number,
  /** Who decides, shown on the screenshots until the server answers. */
  me: { id: string; name: string } | null = null,
) {
  const next = useDesign() === 'next'
  const change: Change<SnapshotDecision, Review.Decided> = {
    what: 'review the screenshots',
    send: ({ snapshotNames, seen, decision, reason }: SnapshotDecision) => {
      const input: Build.SnapshotReviewInput = {
        snapshotNames,
        decision,
        ...(reason ? { reason } : {}),
        seen,
      }
      return post<Review.Decided>(
        projectPath(workspace, project, 'builds', number, 'snapshots', 'review'),
        input,
      )
    },
    patches: ({ snapshotNames, decision, reason }) => [
      patchOf<Build.Detail>(keys.build(workspace, project, number), (d) =>
        withSnapshotDecisions(d, snapshotNames, decision, reason ?? null, me, new Date()),
      ),
    ],
    refresh: () => [...reviewChanged(workspace, project, number), keys.projects()],
    said: (answer, { snapshotNames, decision, message: all, undone, onLeftOut }) => {
      const { leftOut = [] } = answer
      if (leftOut.length > 0) onLeftOut?.(leftOut.flatMap((l) => (l.name === null ? [] : [l.name])))
      const saved = savedNames(snapshotNames, answer)
      if (leftOut.length > 0 && saved.length === 0) {
        return { message: nothingDecided(decision, leftOut, number) }
      }
      const message =
        leftOut.length === 0 ? all : `${decidedMessage(decision, saved)}${leftOutNote(answer)}`
      return {
        // No token: the decision changed nothing (everything was decided that way already).
        message:
          answer.undo || keptNote(answer) || leftOut.length > 0
            ? `${message}${keptNote(answer)}`
            : NOTHING,
        undo: answer.undo,
        scope: { workspace, project },
        undoFailed: `Couldn't undo: ${decidedMessage(decision, saved).toLowerCase()}`,
        ...(undone ? { undone } : {}),
      }
    },
    queue: () => decisionQueue(workspace, project),
  }
  return useChange(next ? withOneToast(change, `${workspace}/${project}/${number}`) : change)
}

/** The decisions' toasts in the next design: one at a time (see `ToastInput.decision`). */
const withOneToast = (
  change: Change<SnapshotDecision, Review.Decided>,
  build: string,
): Change<SnapshotDecision, Review.Decided> => ({
  ...change,
  said: (answer, vars) => {
    const said = change.said?.(answer, vars)
    if (!said) return null
    const { snapshotNames, decision, message, leftOut = false } = vars
    // Undo is offered on what was decided, not on what the server left as it was.
    const names = savedNames(snapshotNames, answer)
    // What the answer adds to the message (what was left out, a build that stays as it is) is
    // there to be read.
    const added = said.message !== message && said.message !== NOTHING
    return { ...said, decision: { build, names, decision, stays: leftOut || added } }
  },
})
