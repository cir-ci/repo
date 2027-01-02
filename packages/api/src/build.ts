import type { Figma } from './figma.ts'
import type { Project } from './project.ts'

export type BuildStatus = 'pending' | 'uploading' | 'processing' | 'complete' | 'error' | 'expired'
export type BuildConclusion = 'no_changes' | 'changes_detected'
export type ReviewStatus = 'pending' | 'approved' | 'rejected'
export type ReviewState = 'approved' | 'rejected'
export type ReviewSource =
  | 'ui'
  | 'github-check'
  | 'github-comment'
  | 'gitlab-comment'
  | 'gitlab-status'
  | 'bitbucket-comment'
  | 'bitbucket-status'
  | 'auto'
  | 'rerun'
export type DiffStatus = 'added' | 'removed' | 'changed' | 'unchanged' | 'failed'

export namespace Build {
  /** Who made the change. `login` comes from the CI or the git host; the rest from a matched member. */
  export interface Author {
    login: string
    name: string | null
    avatarUrl: string | null
  }

  export interface Counts {
    added: number
    removed: number
    changed: number
    unchanged: number
    failed: number
    total: number
  }

  /** One of the screenshots a list shows of a build. */
  export interface Preview {
    name: string
    status: 'changed' | 'added' | 'removed'
    /** See `DiffItem.footprint`. */
    footprint: string | null
  }

  export interface ListItem {
    id: string
    number: number
    name: string
    /**
     * Its pull request's title, else the first line of its commit's message: one line of plain text
     * from outside, at most 200 characters. Null when neither is known (every build made before
     * titles were recorded). Absent from older servers.
     */
    title?: string | null
    commitSha: string
    branch: string | null
    prNumber: number | null
    status: BuildStatus
    conclusion: BuildConclusion | null
    reviewStatus: ReviewStatus
    createdAt: string
    counts: Counts
    /** Its first 3 changed, added or removed screenshots, by name. Absent from older servers. */
    preview?: Preview[]
    author: Author | null
  }

  export interface ImageRef {
    sha256: string
    width: number | null
    height: number | null
  }

  /** The current decision on one snapshot. */
  export interface SnapshotReview {
    /** What `SeenSnapshot.decision` names. Absent from older servers, and until it is saved. */
    id?: string
    decision: ReviewState
    /** Null for automatic approvals, or when the reviewer's account is gone. */
    reviewer: { id: string; name: string } | null
    /** ISO time. */
    at: string
    /** Why it was rejected, when the reviewer said. */
    reason: string | null
  }

  export interface DiffItem {
    /** The comparison's: compared again, a screenshot gets a new one. */
    id: string
    name: string
    status: DiffStatus | null
    score: number | null
    changedPixels: number | null
    sizeChanged: boolean
    /**
     * Where a changed screenshot differs, on a canvas as wide and high as the larger of the two
     * images: a grid of 24 columns by 15 rows as 360 digits, row by row from the top left. 0: nothing
     * changed there; 1 to 9: how much of the cell did. Null for other statuses, for a pair that
     * couldn't be compared, and for builds made before footprints. Absent from older servers.
     */
    footprint?: string | null
    /**
     * The boxes around the changed areas, top to bottom (at most 20): `[x, y, width, height]` as
     * fractions (0 to 1) of the same canvas. Null when `footprint` is.
     */
    changedAreas?: [x: number, y: number, width: number, height: number][] | null
    errorMessage: string | null
    head: (ImageRef & { thumbnail: string | null; metadata: Record<string, unknown> }) | null
    base: (ImageRef & { thumbnail: string | null }) | null
    diff: ImageRef | null
    /** The Figma frame this snapshot is linked to; absent or null when there is none. */
    figma?: Figma.Frame | null
    /** The decision on this snapshot; null while it has none. */
    review: SnapshotReview | null
  }

  /** `POST …/builds/:number/snapshots/review`. */
  export interface SnapshotReviewInput {
    /** Some screenshots by name, or `undecided` for every changed one with no decision yet. */
    snapshotNames: string[] | 'undecided'
    decision: ReviewState
    reason?: string
    /**
     * What the person saw of each screenshot. With it only those still as they were seen are
     * decided; the answer's `leftOut` has the others, also any that isn't in this list. Without
     * it, they are decided whatever happened to them since. `undecided` with it: those of this list
     * that were seen without a decision.
     */
    seen?: SeenSnapshot[]
  }

  /** A screenshot of a build as a person saw it, before deciding on it. */
  export interface SeenSnapshot {
    name: string
    /** `DiffItem.id`. */
    comparison: string
    /**
     * `SnapshotReview.id` of the decision it had, null for none. Leave it out only when that was the
     * person's own and is still being saved: then anything but somebody else's decision is fine.
     */
    decision?: string | null
  }

  /** `POST …/builds/:number/review`. */
  export interface ReviewInput {
    state: ReviewState
    reason?: string
    /**
     * For a build without changes: what the person saw of it. It is decided only if it is still so;
     * otherwise `leftOut` says why not. A build with changes is refused with this: say what was seen
     * of each screenshot instead (`SnapshotReviewInput`).
     */
    seen?: SeenBuild
  }

  /** A build without changes as a person saw it. */
  export interface SeenBuild {
    /** `Detail.build.completedAt`. */
    completedAt: string | null
    /**
     * `Review.id` of the decision in force: the newest in `Detail.reviews` that says what
     * `reviewStatus` does; null while it is pending. Left out as in `SeenSnapshot`.
     */
    decision?: string | null
  }

  /** One approve/reject decision. */
  export interface Review {
    /** Absent from older servers. */
    id?: string
    state: ReviewState
    source: ReviewSource
    /** Why it was rejected, when the reviewer said. */
    reason: string | null
    /** Null for automatic approvals. */
    userName: string | null
    createdAt: string
  }

  export interface Detail {
    project: Project.Info
    build: ListItem & {
      baseBranch: string | null
      ancestryStatus: 'ok' | 'missing' | 'truncated'
      baselineSource: 'cli' | 'provider' | 'fallback' | 'none' | null
      errorMessage: string | null
      /**
       * Whether it can be compared again: false while it isn't finished, and for a failed build
       * whose upload never finished (it has to be uploaded again). Absent from older servers.
       */
      canRerun?: boolean
      completedAt: string | null
    }
    baseline: { number: number; commitSha: string; branch: string | null } | null
    /** Decisions, newest first. */
    reviews: Review[]
    diffs: DiffItem[]
    /** Issues created from the build in Linear or Jira, oldest first. */
    issues: { key: string; url: string; title: string }[]
    /** The project's review target and when the soonest open, unsnoozed request is due (ISO). */
    reviewTarget: { hours: number | null; dueAt: string | null }
    /** The member the build's author is matched to; null when the author is only a git login. */
    authorUserId: string | null
    /** The people notified about the build: its author and whoever was asked to review. */
    watchers: { id: string; name: string; image: string | null }[]
    /** The pull request the build is for; `repo` (`owner/name`) when a repository is connected. */
    pullRequest: { number: number; repo: string | null } | null
    /**
     * The newest build that replaced this one on its branch; null on the default branch and when
     * the project keeps older reviews open. Absent from older servers.
     */
    replacedBy?: { number: number } | null
  }
}

export namespace Snapshot {
  /** One build in a snapshot's history. */
  export interface HistoryEntry {
    build: {
      number: number
      branch: string | null
      status: BuildStatus
      reviewStatus: ReviewStatus
      createdAt: string
    }
    /** How the snapshot compared in that build; null while it is not compared yet. */
    status: DiffStatus | null
    /** Who approved the snapshot there (its own approval, else the build's); null when nobody did. */
    approvedBy: { id: string; name: string } | null
    /** The screenshot in that build (the baseline's for a removed one); null when there is none. */
    image: (Build.ImageRef & { thumbnail: string | null }) | null
  }

  /** `GET …/snapshots/:name/history?limit=5&branch=…`. */
  export interface History {
    defaultBranch: string
    /** Newest first. */
    default: HistoryEntry[]
    /** The viewed branch's builds; null when none was asked for or it is the default branch. */
    branch: HistoryEntry[] | null
  }
}

export namespace WorkspaceBuilds {
  /** A build in the workspace-wide list: the usual item, and the project it belongs to. */
  export interface Item extends Build.ListItem {
    project: { slug: string; name: string }
  }

  /** `GET /api/workspaces/:workspace/builds`: a page, newest first. */
  export interface List {
    workspace: { slug: string; name: string }
    builds: Item[]
    /** The cursor (`before`) of the next page; null on the last one. */
    next: string | null
  }

  export type Group = 'status' | 'author' | 'branch' | 'project'

  /** One group of a builds list, counted over every page. */
  export interface GroupCount {
    /**
     * The value of the list's filter that shows exactly these builds. `status`: for the filter
     * `state` (uploading, processing, failed, expired, rejected, no_changes, approved or review);
     * `author`: `login:` and a git login in lower case, or `member:` and a user ID when there is none; `branch`:
     * its name; `project`: its slug. Null for builds with no author or branch: `without=author` or
     * `without=branch`.
     */
    key: string | null
    /** The author's or project's name; null when the key says it. */
    label: string | null
    count: number
  }

  /**
   * `GET /api/workspaces/:workspace/builds/counts?project=&group=` with the filters of the list:
   * the 100 largest groups, and the total over all of them.
   */
  export interface Counts {
    total: number
    groups: GroupCount[]
  }

  /** One suggestion for the author or reviewer chip. */
  export interface Suggestion {
    /** What the filter takes: a user id, or (for unmatched authors) a git login. */
    value: string
    label: string
    kind: 'member' | 'login'
  }

  /** One branch of the branch picker. */
  export interface Branch {
    name: string
    /** ISO datetime of the newest build on it. */
    lastBuildAt: string
  }

  /** `GET /api/workspaces/:workspace/builds/branches?project=&q=&limit=`, most recently built first. */
  export interface Branches {
    branches: Branch[]
  }

  /** `GET /api/workspaces/:workspace/builds/suggestions?field=&q=`. */
  export interface Suggestions {
    suggestions: Suggestion[]
  }
}
