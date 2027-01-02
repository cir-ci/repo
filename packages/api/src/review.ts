import type { Build, BuildConclusion, BuildStatus, ReviewState, ReviewStatus } from './build.ts'
import type { Undo } from './undo.ts'

export type ReviewRequestState = 'open' | 'done' | 'superseded' | 'dismissed'
export type SnoozeKind = 'next_push' | 'tomorrow' | 'next_week' | 'date'

export namespace Review {
  /** `POST …/builds/:number/review` and `…/snapshots/review`: the build after the decision. */
  export interface Decided extends Undo.Field {
    build: {
      number: number
      status: BuildStatus
      conclusion: BuildConclusion | null
      reviewStatus: ReviewStatus
    }
    /**
     * Numbers of default-branch builds that had taken over the decision this one changes. They keep
     * it, and stay the baseline: the change is already merged. Left out when there are none.
     */
    keptOnDefaultBranch?: number[]
    /**
     * What wasn't decided, because it is no longer what the request's `seen` says. It stays as it is.
     * Left out when there is none.
     */
    leftOut?: LeftOut[]
  }

  /** A screenshot that a decision left as it is. */
  export interface LeftOut {
    /** Null for the build itself, one without changes. */
    name: string | null
    /**
     * `not_seen`: it isn't in `seen`. `compared_again`: it isn't the comparison the person saw, or has
     * nothing to decide any more. `decided_since`: somebody decided, or took the decision back.
     */
    reason: 'not_seen' | 'compared_again' | 'decided_since'
    /** The decision in force; `by` is null for an automatic one, or a reviewer whose account is gone. */
    decision: { decision: ReviewState; by: string | null } | null
  }

  /** `POST …/review-requests/:id/snooze`. */
  export interface Snoozed extends Undo.Field {
    id: string
    snoozeKind: SnoozeKind | null
    snoozedUntil: string | null
  }

  /**
   * The Reviews page's tabs: asked of you, asked by you, asked of you and put off, asked of you
   * and closed since (latest 50), every open request in the workspace.
   */
  export type Tab = 'for-you' | 'created' | 'snoozed' | 'reviewed' | 'all-open'

  /**
   * Why a request is not a first ask: the reviewer rejected an earlier build of the branch, or
   * was asked about this build before.
   */
  export type Reason = { kind: 'rejected_earlier'; buildNumber: number } | { kind: 're_requested' }

  /** Someone asked to review a build. */
  export interface Request {
    id: string
    state: ReviewRequestState
    createdAt: string
    /** When the project's review target runs out; null when the project has none. */
    dueAt: string | null
    /** Milliseconds past `dueAt`; 0 when on time, snoozed, answered or without a target. */
    overdueByMs: number
    snoozedUntil: string | null
    snoozeKind: SnoozeKind | null
    /** When the request closed; null while it is open. */
    closedAt: string | null
    /** The reviewer's own last decision on the build; null while open or when someone else decided. */
    decision: 'approved' | 'rejected' | null
    reason: Reason | null
    /** The build this one was compared with; null when it had no baseline. */
    baseline: { number: number; branch: string | null } | null
    reviewer: { id: string; name: string; image: string | null }
    /** Null when whoever asked has since left. */
    requestedBy: { id: string; name: string; image: string | null } | null
    /** Who asked, by the name they had when asking; what to show when `requestedBy` is null. Null when the system asked. */
    requestedByName: string | null
    build: {
      number: number
      /** The build's name; "default" for a project's only build per commit. */
      name: string
      /** What the build is called (see `Build.ListItem.title`). */
      title?: string | null
      branch: string | null
      prNumber: number | null
      commitSha: string
      status: BuildStatus
      conclusion: BuildConclusion | null
      reviewStatus: ReviewStatus
      /** See `Build.ListItem.preview`. */
      preview?: Build.Preview[]
    }
    /** `diffThreshold`: the project's minimum change (0 to 1), where its size groups start. */
    project: { slug: string; name: string; diffThreshold: number }
    workspace: { slug: string; name: string }
    /** How the build's screenshots compare with the baseline. */
    changes: { changed: number; added: number; removed: number; unchanged: number; failed: number }
    /**
     * The build's changed screenshots, biggest change first (at most 60): the dashboard groups
     * them by how much changed.
     */
    changedScreenshots: {
      name: string
      /** Fraction of the screenshot that differs, 0 to 1; null when not measured. */
      score: number | null
      /** The head image and its thumbnail; null when the screenshot has no head image. */
      sha256: string | null
      thumbnail: string | null
    }[]
    /** How many of the build's changed screenshots are flaky on the project's default branch. */
    flakyChanges: number
  }

  /** `GET /api/reviews?tab=…`: one tab of the Reviews page, most urgent first. */
  export interface List {
    tab: Tab
    requests: Request[]
  }

  /** `POST …/builds/:number/review-requests`: the request, new or already open. */
  export interface Requested {
    id: string
    state: ReviewRequestState
    dueAt: string | null
    /** False when the reviewer already had an open request for this build. */
    created: boolean
  }

  /** `POST …/builds/request-review`: one entry per build and reviewer. */
  export interface BulkRequested extends Undo.Field {
    requests: (Requested & { buildId: string; reviewerId: string })[]
  }
}
