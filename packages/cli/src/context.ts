import { readFileSync } from 'node:fs'

import { detectCi } from './ci-env.ts'
import { UsageError } from './errors.ts'
import { commitSubject, type gitRunner, localHead } from './git.ts'

/**
 * What the CI says about this build, with the commit and branch taken from the checkout when it
 * says nothing; fails when no commit can be found either way.
 */
export async function buildContext(
  env: Record<string, string | undefined>,
  git: gitRunner.Runner,
): Promise<detectCi.Context & { commitSha: string }> {
  const { borrowed, ...ci } = detectCi(env, (path) => JSON.parse(readFileSync(path, 'utf8')))
  if (!ci.commitSha || !ci.branch) {
    const local = await localHead(git)
    ci.commitSha ??= local.sha ?? borrowed?.sha
    // A detached checkout reports no branch, so this only fills in a real one. A job on a borrowed
    // commit has the default branch checked out without being about it.
    if (!ci.branch && local.branch && !(borrowed && local.branch === borrowed.branch)) {
      ci.branch = local.branch
    }
  }
  const { commitSha } = ci
  if (!commitSha) {
    throw new UsageError(
      'Could not determine the commit. Run inside a git checkout or set CIRCI_COMMIT.',
    )
  }
  // The commit's own subject: a CI may name another commit's (a merge result), or none.
  const commitTitle = (await commitSubject(git, commitSha)) ?? ci.commitTitle
  return { ...ci, commitSha, ...(commitTitle ? { commitTitle } : {}) }
}
