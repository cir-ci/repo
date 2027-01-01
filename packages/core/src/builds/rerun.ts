/**
 * Whether a build can be compared again: a finished one, or a failed one whose upload did finish.
 * A build that failed because its upload never did (a CI shard died, the job was canceled) has only
 * part of its screenshots, so comparing it would report the missing ones as removed.
 */
export function canRerun(build: { status: string; finalizedAt: Date | null }): boolean {
  if (build.status === 'complete') return true
  return build.status === 'error' && build.finalizedAt !== null
}
