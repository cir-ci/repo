import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { collectAncestry, commitSubject, gitRunner, remoteBranchTip } from '#src/git.ts'

const exec = promisify(execFile)
const env = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
}
async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await exec('git', args, { cwd, env })
  return stdout.trim()
}
async function commit(cwd: string, msg: string): Promise<string> {
  await git(cwd, 'commit', '--allow-empty', '-q', '-m', msg)
  return git(cwd, 'rev-parse', 'HEAD')
}

let root: string
let remote: string
const c: Record<string, string> = {}

/**
 * History on the "remote":
 *
 *   m1 ─ m2 ─ m3 ─ m4        main
 *          └─ f1 ─ f2        feature (forked at m2)
 */
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'circi-git-'))
  remote = join(root, 'remote')
  await exec('git', ['init', '-q', '-b', 'main', remote], { env })
  // Commits must be created one after another, so no Promise.all here.
  c.m1 = await commit(remote, 'm1')
  c.m2 = await commit(remote, 'm2')
  await git(remote, 'checkout', '-q', '-b', 'feature')
  c.f1 = await commit(remote, 'f1')
  c.f2 = await commit(remote, 'f2')
  await git(remote, 'checkout', '-q', 'main')
  c.m3 = await commit(remote, 'm3')
  c.m4 = await commit(remote, 'm4')
})
afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

let n = 0
/** A depth-1 clone of one branch, like CI checkouts (file:// so --depth is honoured). */
async function shallowClone(branch: string): Promise<string> {
  n += 1
  const dir = join(root, `clone-${n}`)
  await exec('git', ['clone', '-q', '--depth', '1', '--branch', branch, `file://${remote}`, dir], {
    env,
  })
  return dir
}

/** A full clone of one branch: all of its history, but not the other branches. */
async function fullClone(branch: string): Promise<string> {
  n += 1
  const dir = join(root, `full-${n}`)
  await exec(
    'git',
    ['clone', '-q', '--single-branch', '--branch', branch, `file://${remote}`, dir],
    { env },
  )
  return dir
}

/** The merge of `feature` into main at m3, as GitHub makes `refs/pull/N/merge`: base first. */
async function mergeCheckout(...depth: string[]) {
  const ref = 'refs/pull/1/merge'
  const tree = await git(remote, 'rev-parse', `${c.m3}^{tree}`)
  const parents = ['-p', c.m3 ?? '', '-p', c.f2 ?? '']
  const sha = await git(remote, 'commit-tree', tree, ...parents, '-m', 'Merge f2 into m3')
  await git(remote, 'update-ref', ref, sha)
  n += 1
  const dir = join(root, `merge-${n}`)
  await exec('git', ['init', '-q', dir], { env })
  await git(dir, 'remote', 'add', 'origin', `file://${remote}`)
  await git(dir, 'fetch', '-q', '--no-tags', ...depth, 'origin', `+${ref}:${ref}`)
  await git(dir, 'checkout', '-q', ref)
  return { dir, sha }
}
const pr = () => ({ headSha: c.f2 ?? '', baseBranch: 'main', isBaseBranchBuild: false })

describe('commitSubject', () => {
  it("is the named commit's first line, and nothing for one that isn't here or isn't a commit", async () => {
    const runner = gitRunner(remote)
    expect(await commitSubject(runner, c.f1!)).toBe('f1')
    expect(await commitSubject(runner, 'f'.repeat(40))).toBeUndefined()
    expect(await commitSubject(runner, '--all')).toBeUndefined()
  })
})

describe('collectAncestry in a full clone', () => {
  it('finds the fork point without turning the clone shallow', async () => {
    const dir = await fullClone('feature')
    const before = await git(dir, 'rev-list', '--count', 'HEAD')
    const res = await collectAncestry(gitRunner(dir), {
      headSha: c.f2 ?? '',
      baseBranch: 'main',
      isBaseBranchBuild: false,
    })
    expect(res).toEqual({ status: 'ok', mergeBaseSha: c.m2, ancestorShas: [c.m2, c.m1] })
    expect(await git(dir, 'rev-parse', '--is-shallow-repository')).toBe('false')
    await expect(readFile(join(dir, '.git', 'shallow'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await git(dir, 'rev-list', '--count', 'HEAD')).toBe(before)
    // The fetch brought the base branch in whole.
    expect(await git(dir, 'rev-list', '--count', 'refs/remotes/origin/main')).toBe('4')
  })

  it('fetches a head it lacks without cutting history either', async () => {
    const dir = await fullClone('main')
    const res = await collectAncestry(gitRunner(dir), {
      headSha: c.f2 ?? '',
      baseBranch: 'main',
      isBaseBranchBuild: false,
    })
    expect(res).toMatchObject({ status: 'ok', mergeBaseSha: c.m2 })
    expect(await git(dir, 'rev-parse', '--is-shallow-repository')).toBe('false')
  })

  it('leaves a default-branch build in a full clone alone', async () => {
    const dir = await fullClone('main')
    const res = await collectAncestry(gitRunner(dir), {
      headSha: c.m4 ?? '',
      baseBranch: 'main',
      isBaseBranchBuild: true,
    })
    expect(res).toEqual({ status: 'ok', mergeBaseSha: c.m4, ancestorShas: [c.m3, c.m2, c.m1] })
    expect(await git(dir, 'rev-parse', '--is-shallow-repository')).toBe('false')
  })
})

describe('collectAncestry', () => {
  it('finds the fork point from a depth-1 PR checkout that lacks the base branch', async () => {
    const dir = await shallowClone('feature')
    const res = await collectAncestry(gitRunner(dir), {
      headSha: c.f2 ?? '',
      baseBranch: 'main',
      isBaseBranchBuild: false,
    })
    expect(res).toEqual({ status: 'ok', mergeBaseSha: c.m2, ancestorShas: [c.m2, c.m1] })
  })

  describe("with the PR merged into today's base checked out", () => {
    it.each([
      ['a depth-1 checkout', ['--depth=1']],
      ['a full checkout', []],
    ])('compares with the base it was merged into: %s', async (_name, depth) => {
      // m3 landed on main after the PR forked at m2: it is in the screenshots, so it is no change
      // of this PR. m4 landed after the merge was made, so it isn't in them.
      const { dir } = await mergeCheckout(...depth)
      const res = await collectAncestry(gitRunner(dir), pr())
      expect(res).toEqual({ status: 'ok', mergeBaseSha: c.m3, ancestorShas: [c.m3, c.m2, c.m1] })
    })

    it('believes the CI when the head is no parent of the merge (squashed first)', async () => {
      const dir = await fullClone('main')
      await git(dir, 'checkout', '-q', '--detach', c.m3 ?? '')
      const sha = await commit(dir, 'f1 and f2, squashed onto m3')
      const res = await collectAncestry(gitRunner(dir), { ...pr(), mergeResultSha: sha })
      expect(res.mergeBaseSha).toBe(c.m3)
      // Without the CI's word another commit in the checkout means nothing.
      expect((await collectAncestry(gitRunner(dir), pr())).mergeBaseSha).toBe(c.m2)
    })
  })

  it('fetches the head commit by SHA when the checkout does not contain it', async () => {
    const dir = await shallowClone('main')
    const res = await collectAncestry(gitRunner(dir), {
      headSha: c.f2 ?? '',
      baseBranch: 'main',
      isBaseBranchBuild: false,
    })
    expect(res).toMatchObject({ status: 'ok', mergeBaseSha: c.m2 })
  })

  it('starts at the parent for default-branch builds, deepening a depth-1 clone', async () => {
    const dir = await shallowClone('main')
    const res = await collectAncestry(gitRunner(dir), {
      headSha: c.m4 ?? '',
      baseBranch: 'main',
      isBaseBranchBuild: true,
    })
    expect(res).toEqual({ status: 'ok', mergeBaseSha: c.m4, ancestorShas: [c.m3, c.m2, c.m1] })
  })

  it('caps the number of ancestors', async () => {
    const dir = await shallowClone('main')
    const res = await collectAncestry(gitRunner(dir), {
      headSha: c.m4 ?? '',
      baseBranch: 'main',
      isBaseBranchBuild: true,
      limit: 2,
    })
    expect(res.ancestorShas).toEqual([c.m3, c.m2])
  })

  it('reports missing history when fetching is disabled on a shallow clone', async () => {
    const dir = await shallowClone('feature')
    const res = await collectAncestry(gitRunner(dir), {
      headSha: c.f2 ?? '',
      baseBranch: 'main',
      isBaseBranchBuild: false,
      fetch: false,
    })
    expect(res).toMatchObject({ status: 'missing', ancestorShas: [] })
    expect(res.warning).toMatch(/Base branch "main" is not available/)
  })

  it('handles the very first commit of a repository', async () => {
    const dir = join(root, 'single')
    await exec('git', ['init', '-q', '-b', 'main', dir], { env })
    const only = await commit(dir, 'first')
    const res = await collectAncestry(gitRunner(dir), {
      headSha: only,
      baseBranch: 'main',
      isBaseBranchBuild: true,
    })
    expect(res).toEqual({ status: 'ok', mergeBaseSha: only, ancestorShas: [] })
  })

  it('reports missing history outside a git repository', async () => {
    const res = await collectAncestry(gitRunner(root), {
      headSha: 'abc1234',
      baseBranch: 'main',
      isBaseBranchBuild: false,
    })
    expect(res).toMatchObject({ status: 'missing', warning: 'Not inside a git repository' })
  })
})

describe('when git refuses', () => {
  it("reads a checkout that belongs to another user, as a container job's does", async () => {
    const dir = await fullClone('feature')
    // Git's own switch for its tests: every folder counts as someone else's.
    process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER = '1'
    try {
      // The clone's remote is a folder too, which git refuses on its own account: no fetch.
      const local = { headSha: c.f2 ?? '', isBaseBranchBuild: true, baseBranch: 'x', fetch: false }
      const res = await collectAncestry(gitRunner(dir), local)
      expect(res).toEqual({ status: 'ok', mergeBaseSha: c.f2, ancestorShas: [c.f1, c.m2, c.m1] })
    } finally {
      delete process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER
    }
  })

  it("says why in git's words, without the credentials of the remote", async () => {
    const dir = await fullClone('feature')
    await git(dir, 'remote', 'set-url', 'origin', 'nope://user:secret@host.invalid/app.git')
    const res = await collectAncestry(gitRunner(dir), {
      headSha: c.f2 ?? '',
      baseBranch: 'main',
      isBaseBranchBuild: false,
    })
    expect(res.warning).toMatch(/^Base branch "main" is not available from origin \(git: .*nope/)
    expect(res.warning).not.toContain('secret')
  })

  it('says what is wrong with a repository it cannot read, not that there is none', async () => {
    const dir = join(root, 'broken')
    await exec('git', ['init', '-q', dir], { env })
    await git(dir, 'config', 'core.repositoryformatversion', '99')
    const options = { headSha: 'abc1234', baseBranch: 'main', isBaseBranchBuild: false }
    const res = await collectAncestry(gitRunner(dir), options)
    expect(res.warning).toMatch(/^Couldn't read the git repository \(git: .*version/)
  })
})

describe('remoteBranchTip', () => {
  it('reads the tip of a branch on the remote', async () => {
    const dir = await shallowClone('feature')
    expect(await remoteBranchTip(gitRunner(dir), 'main')).toBe(c.m4)
    expect(await remoteBranchTip(gitRunner(dir), 'nope')).toBeUndefined()
  })
})
