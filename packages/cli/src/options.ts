export namespace CirciOptions {
  /** One shard of a parallel build; the build is processed once all `total` shards arrive. */
  export interface Shard {
    /** 0-based. */
    index: number
    total: number
    /** Ties the shards together. Default: the CI run's ID. */
    nonce?: string
  }

  /**
   * The options every CirCI integration that writes screenshots and uploads them when it is done
   * shares (`@circi/vitest`'s reporter, `@circi/storybook`'s addon): same names, same meanings,
   * same defaults.
   */
  export interface Common {
    /** CirCI address. Default: `CIRCI_API_URL`. */
    apiUrl?: string
    /** Project CI token. Default: `CIRCI_TOKEN`. */
    token?: string
    /** Build name; give each kind of build its own. Each integration has its own default. */
    name?: string
    /**
     * The folder that holds the captures, relative to the project root. Default `.circi/screenshots`.
     * Each tool writes, cleans and uploads only its own folder inside it: `<dir>/vitest`,
     * `<dir>/storybook`, `<dir>/cypress`.
     */
    dir?: string
    /** Empty this tool's folder in `dir` when the run starts, so a build holds only this run's captures. Default false. */
    clean?: boolean
    /** Project root to look in. Default: the working directory (Vitest: the root of the run). */
    root?: string
    /**
     * Wait for the result and fail the run when changes need review. It is a gate, so whatever keeps
     * it from getting a result fails the run too: a failed upload, no screenshots, or on CI no
     * `CIRCI_TOKEN` (runs without secrets are skipped: a fork's pull request, Dependabot, inside a GitHub fork). Default false.
     */
    wait?: boolean
    /** Fail the run if the upload fails, also without `wait`. Default false. */
    strict?: boolean
    /** This process's shard, if not given on the command line. */
    shard?: Shard
    log?: (line: string) => void
  }

  /** What the integrations that sit in a test runner (`@circi/vitest`, `@circi/cypress`) add. */
  export interface TestRun extends Common {
    /**
     * Upload even when tests failed or the run was interrupted. By default such a run uploads
     * nothing: the screenshots it didn't get to would show up in CirCI as removed. Default false.
     */
    uploadOnFailure?: boolean
  }
}
