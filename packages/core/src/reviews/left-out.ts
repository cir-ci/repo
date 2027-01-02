/**
 * Whether a screenshot (or a build without changes) is still what a person saw when they decided on
 * it. They name the comparison they looked at and the decision it had; only what is still so is
 * decided, and anything else is left as it is, with the reason.
 */
export const LEFT_OUT_REASONS = ['not_seen', 'compared_again', 'decided_since'] as const
/**
 * - `not_seen`: the person didn't say they saw it (it came since).
 * - `compared_again`: it isn't the comparison they saw, or has nothing to decide any more.
 * - `decided_since`: it is, but the decision in force is another one, or was taken back.
 */
export type LeftOutReason = (typeof LEFT_OUT_REASONS)[number]

/** Undefined when it may be decided. */
export function whyLeftOut({ seen, now, deciding }: whyLeftOut.Input): LeftOutReason | undefined {
  if (!seen) return 'not_seen'
  if (!now || now.comparison !== seen.comparison) return 'compared_again'
  const own = deciding.userId !== null && now.decision?.userId === deciding.userId
  // The same answer again: a request sent twice because the first answer got lost.
  if (own && now.decision?.decision === deciding.decision) return undefined
  if (seen.decision === undefined) return now.decision && !own ? 'decided_since' : undefined
  return (now.decision?.id ?? null) === seen.decision ? undefined : 'decided_since'
}

export namespace whyLeftOut {
  export interface Input {
    seen:
      | {
          comparison: string | null
          /**
           * The decision it had; null for none. Left out when the person's own was still being saved,
           * so that they don't know its ID: then only somebody else's decision counts as another one.
           */
          decision?: string | null | undefined
        }
      | undefined
    /** Undefined when there is nothing to decide. */
    now:
      | {
          comparison: string | null
          decision:
            | { id: string; userId: string | null; decision: 'approved' | 'rejected' }
            | undefined
        }
      | undefined
    deciding: { userId: string | null; decision: 'approved' | 'rejected' }
  }
}
