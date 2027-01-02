/** Taking back what a person just did. */
export namespace Undo {
  /**
   * What an undoable action returns as `undo`: the token for `POST …/undo/:id` (a project's actions
   * under `/api/projects/:workspace/:project/undo/:id`, the inbox's under `/api/inbox/undo/:id`). Only
   * the same person, once, until `expiresAt`; 409 when something newer changed the same thing.
   * Null when the action changed nothing, so there is nothing to undo.
   */
  export interface Token {
    id: string
    expiresAt: string
  }

  /** The `undo` field of an action's answer. */
  export interface Field {
    undo: Token | null
  }

  /** The body of `POST …/undo/:id`, for a project's actions. */
  export interface Input {
    /** Of a decision on several screenshots, only these (the others were decided again since). */
    only?: readonly string[]
  }

  /** `POST …/undo/:id`. */
  export interface Done {
    undone: true
  }
}
