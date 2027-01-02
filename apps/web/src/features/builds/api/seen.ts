import type { Build, Review, ReviewState } from '@circi/api'

/**
 * What a decision says the person saw, so that the server saves it only for what is still so, and how
 * a toast tells what it left out.
 */

/** A decision without an ID is the person's own that is still being saved: sent as not known. */
const decisionSeen = (review: { id?: string } | null | undefined): { decision?: string | null } => {
  if (!review) return { decision: null }
  return review.id === undefined ? {} : { decision: review.id }
}

/** These screenshots as the page has them. */
export function seenShots(
  diffs: readonly Build.DiffItem[],
  names: readonly string[],
): Build.SeenSnapshot[] {
  const wanted = new Set(names)
  return diffs.flatMap((d) =>
    wanted.has(d.name) ? [{ name: d.name, comparison: d.id, ...decisionSeen(d.review) }] : [],
  )
}

/** A build without changes as the page has it. */
export const seenBuild = ({
  build,
  reviews,
}: Pick<Build.Detail, 'build' | 'reviews'>): Build.SeenBuild => ({
  completedAt: build.completedAt,
  ...decisionSeen(
    build.reviewStatus === 'pending'
      ? null
      : (reviews.find((r) => r.state === build.reviewStatus) ?? {}),
  ),
})

/** "Approved home", "Rejected 3 screenshots". */
export const decidedMessage = (decision: ReviewState, names: readonly string[]): string => {
  const verb = decision === 'approved' ? 'Approved' : 'Rejected'
  return `${verb} ${names.length === 1 ? names[0] : `${names.length} screenshots`}`
}

/** The names a decision was saved for. */
export function savedNames(
  names: readonly string[],
  { leftOut = [] }: Pick<Review.Decided, 'leftOut'>,
): string[] {
  const out = new Set(leftOut.map((l) => l.name))
  return names.filter((name) => !out.has(name))
}

/** "was rejected by Ada Lovelace meanwhile". */
function whatHappened({ reason, decision }: Review.LeftOut): string {
  if (reason === 'not_seen') return 'is new'
  if (reason === 'compared_again') return 'was compared again meanwhile'
  if (!decision) return 'had its decision taken back meanwhile'
  return `was ${decision.decision}${decision.by ? ` by ${decision.by}` : ''} meanwhile`
}

/**
 * The end of a toast about a decision that left some screenshots as they are: ", but not home: it was
 * compared again meanwhile". Empty when there are none.
 */
export function leftOutNote({ leftOut = [] }: Pick<Review.Decided, 'leftOut'>): string {
  const [first] = leftOut
  if (!first) return ''
  if (leftOut.length > 1) return `, but not ${leftOut.length} others: they changed meanwhile`
  return `, but not ${first.name ?? 'the build'}: it ${whatHappened(first)}`
}

/** The toast when all of it was left out: "Nothing approved: home was compared again meanwhile". */
export function nothingDecided(
  decision: ReviewState,
  leftOut: readonly Review.LeftOut[],
  number: number,
): string {
  const [first] = leftOut
  const what =
    first && leftOut.length === 1
      ? `${first.name ?? `build #${number}`} ${whatHappened(first)}`
      : `${leftOut.length} screenshots changed meanwhile`
  return `Nothing ${decision}: ${what}`
}
