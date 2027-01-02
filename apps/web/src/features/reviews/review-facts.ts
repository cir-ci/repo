import type { Activity, Build, Review } from '@circi/api'
import { isAwaited } from '@circi/core'
import type { Status } from '@circi/ui'

import { shotDecision } from '#features/builds/diff-status.ts'
import { needsDecision, openReviewerPeople } from '#features/builds/review-model.ts'

import { decisionLabel, requestStatus } from './api.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** "6 hours", "3 days", "under an hour": a length of time in one unit, rounded down. */
export function spanText(ms: number): string {
  if (ms < HOUR) return 'under an hour'
  const [n, unit] = ms < 2 * DAY ? [Math.floor(ms / HOUR), 'hour'] : [Math.floor(ms / DAY), 'day']
  return `${n} ${unit}${n === 1 ? '' : 's'}`
}

export interface DueFact {
  text: string
  late: boolean
  /** A second line with a time in it ("Was due" 6 hours ago), else `detail`. */
  at?: { label: string; iso: string }
  detail?: string
}

/** When the review is due, or how it ended. `hours` is the project's target, when it is known. */
export function dueFact(r: Review.Request, hours: number | null, now: number): DueFact {
  if (!isAwaited(r, r.build)) {
    const { label } = requestStatus(r)
    return {
      text: decisionLabel(r) ?? label,
      late: false,
      at: r.closedAt ? { label: 'Closed', iso: r.closedAt } : { label: 'Asked', iso: r.createdAt },
    }
  }
  if (r.snoozedUntil)
    return { text: 'Snoozed', late: false, at: { label: 'Comes back', iso: r.snoozedUntil } }
  if (r.snoozeKind === 'next_push')
    return { text: 'Snoozed', late: false, detail: 'Comes back at the next push' }
  if (!r.dueAt)
    return { text: 'No due time', late: false, detail: 'It had no target when it was asked' }
  const left = Date.parse(r.dueAt) - now
  if (left < 0)
    return {
      text: `Overdue by ${spanText(-left)}`,
      late: true,
      ...(hours === null
        ? { at: { label: 'Was due', iso: r.dueAt } }
        : { detail: `Target is ${hours} ${hours === 1 ? 'hour' : 'hours'}` }),
    }
  return {
    text: `Due in ${spanText(left)}`,
    late: false,
    detail:
      hours === null
        ? "The project's target"
        : `Target is ${hours} ${hours === 1 ? 'hour' : 'hours'}`,
  }
}

/**
 * What CirCI knows about the merge: where the review stands and for which pull request. Whether the
 * git host holds the merge back is the repository's setting, which CirCI can't see, so it isn't said.
 */
export function mergeFact(r: Review.Request): { status: Status; text: string; detail: string } {
  const { status, label } = requestStatus(r)
  const { prNumber, branch } = r.build
  const what = prNumber === null ? 'No pull request' : `PR #${prNumber}`
  const text =
    r.build.status !== 'complete'
      ? label
      : {
          pending: 'Waits for a review',
          approved: 'Approved',
          rejected: 'Changes asked for',
        }[r.build.reviewStatus]
  return { status, text, detail: branch ? `${what} from ${branch}` : what }
}

export interface ReviewerLine {
  person: { id: string; name: string; image: string | null }
  /** "waiting", "approved", "rejected", "2 of 5". */
  state: string
}

/**
 * Everyone who was asked or has decided, the request's own reviewer first, and how far each is.
 * Without the build's detail (still loading) that is the request's reviewer alone.
 */
export function reviewerLines(
  r: Review.Request,
  events: readonly Activity.Event[],
  detail: Build.Detail | undefined,
): ReviewerLine[] {
  const shots = detail?.diffs.filter(needsDecision) ?? []
  const people = new Map<string, ReviewerLine['person']>([[r.reviewer.id, r.reviewer]])
  for (const p of openReviewerPeople(events))
    if (!people.has(p.id)) people.set(p.id, { id: p.id, name: p.name, image: p.image ?? null })
  for (const { review } of shots)
    if (review?.reviewer && !people.has(review.reviewer.id))
      people.set(review.reviewer.id, { ...review.reviewer, image: null })
  return [...people.values()].map((person) => {
    const own = shots.filter((d) => d.review?.reviewer?.id === person.id)
    const state = own.some((d) => shotDecision(d, 'pending') === 'rejected')
      ? 'rejected'
      : own.length > 0
        ? own.length === shots.length
          ? 'approved'
          : `${own.length} of ${shots.length}`
        : ((person.id === r.reviewer.id ? r.decision : null) ??
          (r.state === 'open' ? 'waiting' : ''))
    return { person, state }
  })
}
