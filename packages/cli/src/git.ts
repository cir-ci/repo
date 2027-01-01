import { execFile } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)

export namespace gitRunner {
  export interface Runner {
    /** Runs git and returns trimmed stdout; throws on a non-zero exit. */
    run(args: string[]): Promise<string>
  }
}

export function gitRunner(cwd: string): gitRunner.Runner {
  // In a CI container the checkout often belongs to another user than the job's, and git then
  // refuses to read it ("detected dubious ownership"). The job runs this checkout's own code, so
  // it's trusted, for our commands only and by its path.
  const root = checkoutRoot(cwd)
  const trust = root ? ['-c', `safe.directory=${root}`] : []
  return {
    async run(args) {
      const { stdout } = await exec('git', [...trust, ...args], {
        cwd,
        maxBuffer: 16 * 1024 * 1024,
      })
      return stdout.trim()
    },
  }
}

/** The folder with the `.git` of the checkout `cwd` is in, as git spells it. */
function checkoutRoot(cwd: string): string | undefined {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return realpathSync(dir).replaceAll('\\', '/')
    if (dir === dirname(dir)) return undefined
  }
}

/** Why a git command failed: the line of its output that says so, without any URL's credentials. */
function gitReason(err: unknown): string | undefined {
  const stderr: unknown = typeof err === 'object' && err !== null ? Reflect.get(err, 'stderr') : ''
  const lines = typeof stderr === 'string' ? stderr.split('\n').map((line) => line.trim()) : []
  const said = lines.find((line) => /^(fatal|error):/.test(line)) ?? lines.find(Boolean)
  if (said) return said.replace(/^(fatal|error): */, '').replace(/\/\/[^/@\s]*@/g, '//')
  return err instanceof Error && 'code' in err && err.code === 'ENOENT'
    ? "couldn't run git"
    : undefined
}

/** `git`, remembering why its last failed fetch failed, for the warning that follows from it. */
function watchFetches(git: gitRunner.Runner) {
  let failure: string | undefined
  return {
    /** ` (git: …)`, or nothing when every fetch worked. */
    failure: () => (failure ? ` (git: ${failure})` : ''),
    async run(args: string[]) {
      try {
        const out = await git.run(args)
        if (args[0] === 'fetch') failure = undefined
        return out
      } catch (err) {
        if (args[0] === 'fetch') failure = gitReason(err)
        throw err
      }
    },
  }
}

async function tryRun(git: gitRunner.Runner, args: string[]): Promise<string | undefined> {
  try {
    return await git.run(args)
  } catch {
    return undefined
  }
}

export namespace collectAncestry {
  export interface Options {
    /** The commit being uploaded: the PR head, never a synthetic merge commit (PLAN §7.1). */
    headSha: string
    /** The commit the CI made by merging the PR into its base, if it says so (`mergeResultSha`). */
    mergeResultSha?: string | undefined
    /** Branch whose history holds the baselines: the PR's base, or the project's default branch. */
    baseBranch: string
    /** True for builds on the default branch itself: history starts at the head's parent. */
    isBaseBranchBuild: boolean
    remote?: string
    /** Fetch missing history from the remote (default true). */
    fetch?: boolean
    /** How many commits to send. */
    limit?: number
    /** Stop deepening a shallow clone after this many commits. */
    maxDepth?: number
  }

  export interface Result {
    status: 'ok' | 'missing' | 'truncated'
    mergeBaseSha?: string
    /** Nearest first. */
    ancestorShas: string[]
    /** Why history is missing or truncated, for the CLI to print. */
    warning?: string
  }
}

const DEEPEN_STEP = 200

/**
 * Collects the history the server uses to pick a baseline (PLAN §7.1 step 3, §7.2), so baseline
 * selection never depends on a git host's API.
 */
export async function collectAncestry(
  runner: gitRunner.Runner,
  options: collectAncestry.Options,
): Promise<collectAncestry.Result> {
  const remote = options.remote ?? 'origin'
  const limit = options.limit ?? 200
  const maxDepth = options.maxDepth ?? 2_000
  const doFetch = options.fetch ?? true
  const git = watchFetches(runner)
  try {
    if ((await git.run(['rev-parse', '--is-inside-work-tree'])) !== 'true') {
      return { status: 'missing', ancestorShas: [], warning: 'Not inside a git work tree' }
    }
  } catch (err) {
    const reason = gitReason(err)
    const warning =
      !reason || reason.startsWith('not a git repository')
        ? 'Not inside a git repository'
        : `Couldn't read the git repository (git: ${reason})`
    return { status: 'missing', ancestorShas: [], warning }
  }
  const head = options.headSha

  let present = await hasCommit(git, head)
  if (!present && doFetch) {
    await tryRun(git, ['fetch', '--no-tags', ...(await depthArgs(git)), remote, head])
    present = await hasCommit(git, head)
  }
  if (!present) {
    return {
      status: 'missing',
      ancestorShas: [],
      warning: `Commit ${head} is not available locally${git.failure()}`,
    }
  }

  if (options.isBaseBranchBuild) {
    // The merge-base of a default-branch build is the head itself; baselines are its ancestors.
    // In a shallow checkout (e.g. depth 1) the parent may not be there yet: deepen until it is.
    const parents = await withDeepening(git, {
      rounds: doFetch ? Math.floor(maxDepth / DEEPEN_STEP) : 0,
      attempt: () => listFirstParent(git, `${head}~1`, limit),
      deepen: () => tryRun(git, ['fetch', '--no-tags', `--deepen=${DEEPEN_STEP}`, remote, head]),
    })
    if (parents === undefined) {
      const root = (await tryRun(git, ['rev-list', '--max-parents=0', head]))?.split('\n') ?? []
      if (root.includes(head)) return { status: 'ok', mergeBaseSha: head, ancestorShas: [] }
      return {
        status: 'missing',
        ancestorShas: [],
        warning: `Could not read the commit history (shallow clone)${git.failure()}`,
      }
    }
    return {
      status: await statusFor(git, parents, limit),
      mergeBaseSha: head,
      ancestorShas: parents,
    }
  }

  // PR / feature branch: find where it forked from the base branch.
  const baseRef = `refs/remotes/${remote}/${options.baseBranch}`
  if (doFetch) {
    // CI checkouts often lack the base branch entirely (GitHub's default fetches only the PR).
    await tryRun(git, [
      'fetch',
      '--no-tags',
      ...(await depthArgs(git)),
      remote,
      `+refs/heads/${options.baseBranch}:${baseRef}`,
    ])
  }
  if (!(await tryRun(git, ['rev-parse', '--verify', '--quiet', `${baseRef}^{commit}`]))) {
    return {
      status: 'missing',
      ancestorShas: [],
      warning: `Base branch "${options.baseBranch}" is not available from ${remote}${git.failure()}`,
    }
  }

  // The screenshots show what is checked out. When that is the PR merged into today's base, they
  // hold everything the base had by then, not only what it had when the PR forked from it.
  const merged = await checkedOutMerge(git, head, options.mergeResultSha)
  if (merged?.baseSha) {
    const { baseSha } = merged
    if (!(await hasCommit(git, baseSha)) && doFetch) {
      await tryRun(git, ['fetch', '--no-tags', ...(await depthArgs(git)), remote, baseSha])
    }
    const ancestors = await listFirstParent(git, baseSha, limit)
    if (ancestors) {
      return {
        status: await statusFor(git, ancestors, limit),
        mergeBaseSha: baseSha,
        ancestorShas: ancestors,
      }
    }
  }
  const tip = merged?.sha ?? head

  const mergeBase = await withDeepening(git, {
    rounds: doFetch ? Math.floor(maxDepth / DEEPEN_STEP) : 0,
    attempt: async () => (await tryRun(git, ['merge-base', tip, baseRef])) || undefined,
    deepen: () =>
      tryRun(git, [
        'fetch',
        '--no-tags',
        `--deepen=${DEEPEN_STEP}`,
        remote,
        tip,
        `+refs/heads/${options.baseBranch}:${baseRef}`,
      ]),
  })
  if (!mergeBase) {
    return {
      status: 'missing',
      ancestorShas: [],
      warning: `No common history with "${options.baseBranch}" within ${maxDepth} commits; use a deeper checkout (e.g. fetch-depth: 0)${git.failure()}`,
    }
  }
  const ancestors = (await listFirstParent(git, mergeBase, limit)) ?? [mergeBase]
  return {
    status: await statusFor(git, ancestors, limit),
    mergeBaseSha: mergeBase,
    ancestorShas: ancestors,
  }
}

/**
 * What is checked out, when it is a merge of `head` made for this run (GitHub's
 * `refs/pull/N/merge`, GitLab's merged results) rather than `head` itself: its commit, and the
 * commit of the base branch `head` was merged into, when it can be told.
 */
async function checkedOutMerge(
  git: gitRunner.Runner,
  head: string,
  mergeResult: string | undefined,
): Promise<{ sha: string; baseSha?: string } | undefined> {
  const sha = (await localHead(git)).sha
  if (!sha || sha === head) return undefined
  const parents = await parentsOf(git, sha)
  const isMerge = parents.length === 2
  if (isMerge && parents.includes(head)) {
    const baseSha = parents.find((parent) => parent !== head)
    return { sha, ...(baseSha ? { baseSha } : {}) }
  }
  // GitLab may squash or rebase first, so the head isn't a parent: then only the CI can say.
  if (sha !== mergeResult) return undefined
  return { sha, ...(isMerge && parents[0] ? { baseSha: parents[0] } : {}) }
}

/**
 * A commit's parents as the commit itself says, not as `HEAD^1` does: where a shallow clone ends,
 * git no longer follows them.
 */
async function parentsOf(git: gitRunner.Runner, sha: string): Promise<string[]> {
  const [headers = ''] = (await tryRun(git, ['cat-file', 'commit', sha]))?.split('\n\n') ?? []
  return [...headers.matchAll(/^parent ([0-9a-f]+)$/gm)].flatMap((m) => m[1] ?? [])
}

/** Branch tip on the remote (PLAN §7.6 branch links); undefined if it can't be read. */
export async function remoteBranchTip(
  git: gitRunner.Runner,
  branch: string,
  remote = 'origin',
): Promise<string | undefined> {
  const out = await tryRun(git, ['ls-remote', remote, `refs/heads/${branch}`])
  return out?.split(/\s+/)[0] || undefined
}

/** Whether `ancestor` is HEAD or one of its ancestors (false when it can't be told). */
export async function isAncestor(
  git: gitRunner.Runner,
  ancestor: string,
  head = 'HEAD',
): Promise<boolean> {
  return (await tryRun(git, ['merge-base', '--is-ancestor', ancestor, head])) !== undefined
}

export async function localHead(git: gitRunner.Runner): Promise<{ sha?: string; branch?: string }> {
  // One call for both: the commit, then the branch (`HEAD` when detached).
  const out = await tryRun(git, ['rev-parse', 'HEAD', '--abbrev-ref', 'HEAD'])
  const [sha, branch] = out?.split('\n') ?? []
  return {
    ...(sha ? { sha } : {}),
    ...(branch && branch !== 'HEAD' ? { branch } : {}),
  }
}

/** The first line of a commit's message; undefined when the commit isn't in the checkout. */
export async function commitSubject(
  git: gitRunner.Runner,
  sha: string,
): Promise<string | undefined> {
  // `--end-of-options`: the commit can come from a variable, and must never read as an option.
  const subject = await tryRun(git, [
    'log',
    '-1',
    '--no-show-signature',
    '--format=%s',
    '--end-of-options',
    sha,
  ])
  return subject?.trim().slice(0, 1000) || undefined
}

async function hasCommit(git: gitRunner.Runner, sha: string): Promise<boolean> {
  return (await tryRun(git, ['cat-file', '-e', `${sha}^{commit}`])) !== undefined
}

/**
 * `--depth` writes `.git/shallow`: on a full clone it would cut the user's history for good, so
 * only a repository that is already shallow gets it. A full clone fetches what is missing whole.
 */
async function depthArgs(git: gitRunner.Runner): Promise<string[]> {
  return (await isShallow(git)) ? [`--depth=${DEEPEN_STEP}`] : []
}

async function isShallow(git: gitRunner.Runner): Promise<boolean> {
  return (await tryRun(git, ['rev-parse', '--is-shallow-repository'])) === 'true'
}

async function listFirstParent(
  git: gitRunner.Runner,
  rev: string,
  limit: number,
): Promise<string[] | undefined> {
  const out = await tryRun(git, ['rev-list', '--first-parent', `--max-count=${limit}`, rev])
  return out === undefined ? undefined : out.split('\n').filter(Boolean)
}

/** Fewer commits than asked for, ending at one that has a parent, means history was cut off, not exhausted. */
async function statusFor(
  git: gitRunner.Runner,
  shas: string[],
  limit: number,
): Promise<'ok' | 'truncated'> {
  const last = shas.at(-1)
  if (shas.length >= limit || !(await isShallow(git))) return 'ok'
  return last && (await parentsOf(git, last)).length === 0 ? 'ok' : 'truncated'
}

/**
 * Tries `attempt`; while it finds nothing and the clone is shallow, fetches more history and
 * tries again, at most `rounds` times. Each step depends on the previous fetch, so it's sequential.
 */
async function withDeepening<T>(
  git: gitRunner.Runner,
  steps: { rounds: number; attempt: () => Promise<T | undefined>; deepen: () => Promise<unknown> },
): Promise<T | undefined> {
  for (let round = 0; ; round += 1) {
    // oxlint-disable-next-line no-await-in-loop -- depends on the previous round's fetch
    const found = await steps.attempt()
    // oxlint-disable-next-line no-await-in-loop -- see above
    if (found !== undefined || round >= steps.rounds || !(await isShallow(git))) return found
    // oxlint-disable-next-line no-await-in-loop -- see above
    await steps.deepen()
  }
}
