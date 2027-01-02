export namespace View {
  /**
   * The filters of a builds list: the query parameters of `GET /api/projects/:workspace/:project`
   * (`@circi/core`'s `BuildFilterValues` is the server-side twin; the contract check ties them).
   */
  export interface Filters {
    /** What the dashboard calls the build, in one word. Newer servers only. */
    state?:
      | 'uploading'
      | 'processing'
      | 'failed'
      | 'expired'
      | 'rejected'
      | 'no_changes'
      | 'approved'
      | 'review'
    /** Only builds with no known author, or no branch. Newer servers only. */
    without?: 'author' | 'branch'
    status?: 'pending' | 'uploading' | 'processing' | 'complete' | 'error' | 'expired'
    review?: 'pending' | 'approved' | 'rejected'
    /** Exactly this branch. */
    branch?: string
    /** A branch whose name contains this text, in any case. */
    branchContains?: string
    /** Free text: a build number, PR number, commit prefix, build name, branch or author. */
    q?: string
    author?: string
    reviewer?: string
    name?: string
    /** ISO datetimes. */
    from?: string
    to?: string
  }

  /** A saved view of the signed-in user's, in a workspace. */
  export interface Item {
    id: string
    name: string
    filters: Filters
    pinned: boolean
    position: number
    /** Null for a view across the whole workspace. */
    project: { slug: string; name: string } | null
    createdAt: string
  }

  /** `GET /api/workspaces/:workspace/views`. */
  export interface List {
    views: Item[]
  }

  /** How many builds a view lists; counting stops at 100, and `more` says there are others. */
  export interface Count {
    id: string
    count: number
    more: boolean
  }

  /** `GET /api/workspaces/:workspace/views/counts`, in the order of the views. */
  export interface Counts {
    counts: Count[]
  }

  /** `POST /api/workspaces/:workspace/views`. */
  export interface CreateBody {
    name: string
    /** A project's slug; omit for a view across the workspace. */
    project?: string
    filters: Filters
    pinned?: boolean
  }

  /** `PATCH /api/workspaces/:workspace/views/:id`: any of these. */
  export interface UpdateBody {
    name?: string
    filters?: Filters
    pinned?: boolean
  }

  /** `PUT /api/workspaces/:workspace/views/order`: every one of the user's views, in the new order. */
  export interface OrderBody {
    ids: string[]
  }
}
