/**
 * How GitHub names the temporary branches of its merge queue:
 * `gh-readonly-queue/<base>/pr-<number>-<base sha>`. A build of one has the number of the pull
 * request being merged, but its commit is the queue's own, not the pull request's.
 */
export const MERGE_QUEUE_BRANCH_PREFIX = 'gh-readonly-queue/'

export function isMergeQueueBranch(branch: string | null): boolean {
  return branch?.startsWith(MERGE_QUEUE_BRANCH_PREFIX) ?? false
}
