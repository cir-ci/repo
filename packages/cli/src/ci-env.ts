/**
 * Reads build context from CI environment variables (PLAN §7.1 step 2). Pure: takes the env and
 * a JSON reader, so every provider is covered by table-driven tests.
 */

/**
 * An id shared by every job of one CI run, so the shards of a parallel build find each other.
 * `undefined` when the CI isn't recognised (pass `--nonce` or `CIRCI_PARALLEL_NONCE` then).
 */
export function ciRunId(env: Record<string, string | undefined>): string | undefined {
  const pick = (...names: string[]) => names.map((n) => env[n]).find((v) => v)
  const base = pick(
    'CIRCI_PARALLEL_NONCE',
    'GITHUB_RUN_ID',
    'CI_PIPELINE_ID',
    'BUILDKITE_BUILD_ID',
    'CIRCLE_WORKFLOW_ID',
    'BITBUCKET_BUILD_NUMBER',
    'BUILD_TAG',
    'BUILD_ID',
    'BUILD_BUILDID',
  )
  // A re-run of a GitHub job is a new attempt and must not join the old build.
  return base && env.GITHUB_RUN_ATTEMPT && !env.CIRCI_PARALLEL_NONCE
    ? `${base}-${env.GITHUB_RUN_ATTEMPT}`
    : base
}

/**
 * Whether running a job again gives it another `ciRunId`: a re-run of some of a build's shards then
 * starts a build that waits for the others, which don't run again.
 */
export function rerunGetsNewId(env: Record<string, string | undefined>): boolean {
  if (env.CIRCI_PARALLEL_NONCE) return false
  return !!env.GITHUB_RUN_ID || (!env.CI_PIPELINE_ID && !!env.CIRCLE_WORKFLOW_ID)
}

/**
 * The commit a CI made for this run by merging the pull request into its base, if it did: what is
 * checked out then is not the pull request's head but what merging it would give.
 */
export function mergeResultSha(env: Record<string, string | undefined>): string | undefined {
  if (env.GITHUB_ACTIONS === 'true' && env.GITHUB_EVENT_NAME === 'pull_request') {
    return env.GITHUB_SHA
  }
  const kind = env.CI_MERGE_REQUEST_EVENT_TYPE
  return kind === 'merged_result' || kind === 'merge_train' ? env.CI_COMMIT_SHA : undefined
}

export namespace detectCi {
  export interface Context {
    provider:
      | 'github'
      | 'gitea'
      | 'gitlab'
      | 'bitbucket'
      | 'circleci'
      | 'buildkite'
      | 'jenkins'
      | 'azure'
      | 'local'
    /** The commit that was built. For PRs this is the PR's head, never a synthetic merge commit. */
    commitSha?: string
    branch?: string
    prNumber?: number
    /** The PR's title, when the CI knows it. */
    prTitle?: string
    /** The message of the commit that was built, when the CI says it; `buildContext` prefers git's. */
    commitTitle?: string
    /** Branch the PR targets. */
    baseBranch?: string
    /** The PR comes from a fork (PLAN §7.6: forks never move branch links); undefined when unknown. */
    fromFork?: boolean
    /** Link to the CI job, for "re-run to unblock" messages. */
    jobUrl?: string
    /** Who triggered the run, as the CI names them. The server may replace it with the PR's author. */
    author?: detectCi.Author
    /**
     * The event started a job on the default branch's latest commit without being about it (a comment,
     * another workflow's checks): neither that commit nor that branch says what the screenshots show.
     * `buildContext` reads the checkout instead, and never takes the default branch from it.
     */
    borrowed?: { sha?: string; branch?: string }
  }

  export interface Author {
    login: string
    email?: string
    /** Sign-in provider the id belongs to, so the server can match a linked account. */
    provider?: string
    providerId?: string
  }
}

type Env = Record<string, string | undefined>

/** Whether a CI runs this: one `detectCi` knows, or any other that sets `CI`, as most do. */
export function isCi(env: Record<string, string | undefined>): boolean {
  const { provider } = detectProvider({ ...env, GITHUB_EVENT_PATH: undefined }, () => undefined)
  return provider !== 'local' || (!!env.CI && env.CI !== 'false' && env.CI !== '0')
}

/** The events for which GitHub keeps the secrets from forks (`push` too from Dependabot). */
const WITHHOLDING_EVENTS = new Set([
  'pull_request',
  'pull_request_review',
  'pull_request_review_comment',
  'push',
])

/**
 * Why a job has no secrets through no fault of its setup, in words that finish "skipped: "; undefined
 * when it should have them. CIs keep secrets from pull requests of forks, and GitHub from Dependabot's.
 */
export function withheldSecrets(
  env: Record<string, string | undefined>,
  readJson: (path: string) => unknown,
): string | undefined {
  const fork = 'this pull request comes from a fork, and CI gives forks no secrets'
  if (env.GITHUB_ACTIONS !== 'true') return detectCi(env, readJson).fromFork ? fork : undefined
  const eventName = env.GITHUB_EVENT_NAME ?? ''
  const event = env.GITHUB_EVENT_PATH ? readJson(env.GITHUB_EVENT_PATH) : undefined
  if (field(field(event, 'repository'), 'fork') === true) {
    return "this repository is a fork, which doesn't have the original's secrets"
  }
  // `workflow_run` and `pull_request_target` jobs have the secrets, whoever the pull request is from.
  if (!WITHHOLDING_EVENTS.has(eventName)) return undefined
  if (eventName !== 'push' && detectCi(env, readJson).fromFork) return fork
  if (env.GITHUB_ACTOR === 'dependabot[bot]') {
    return "Dependabot started this run, and GitHub gives it only Dependabot's own secrets"
  }
  return undefined
}
type ReadJson = (path: string) => unknown

export function detectCi(env: Env, readJson: ReadJson): detectCi.Context {
  const ctx = detectProvider(env, readJson)
  const author = detectAuthor(ctx.provider, env)
  return applyOverrides(author ? { ...ctx, author } : ctx, env)
}

function detectProvider(env: Env, readJson: ReadJson): detectCi.Context {
  if (env.GITHUB_ACTIONS === 'true')
    return github(env, readJson, env.GITEA_ACTIONS === 'true' ? 'gitea' : 'github')
  if (env.GITLAB_CI === 'true') return gitlab(env)
  if (env.BITBUCKET_BUILD_NUMBER) return bitbucket(env)
  if (env.CIRCLECI === 'true') return circleci(env)
  if (env.BUILDKITE === 'true') return buildkite(env)
  if (env.JENKINS_URL) return jenkins(env)
  if (env.TF_BUILD === 'True' || env.TF_BUILD === 'true') return azure(env)
  return { provider: 'local' }
}

const PULL_REQUEST_EVENTS = new Set([
  'pull_request',
  'pull_request_target',
  'pull_request_review',
  'pull_request_review_comment',
])

/**
 * Events GitHub runs on the default branch's latest commit though they are about something else, with
 * that commit in GITHUB_SHA. `schedule` and `workflow_dispatch` are about that branch, so not here.
 */
const BORROWING_EVENTS = new Set([
  'branch_protection_rule',
  'check_run',
  'check_suite',
  'delete',
  'discussion',
  'discussion_comment',
  'fork',
  'gollum',
  'issue_comment',
  'issues',
  'label',
  'milestone',
  'page_build',
  'public',
  'repository_dispatch',
  'status',
  'watch',
  'workflow_run',
])

/** The events whose payload says more than the environment. */
const READ_EVENTS = new Set([
  ...PULL_REQUEST_EVENTS,
  'workflow_run',
  'merge_group',
  'issue_comment',
])

/**
 * A `workflow_run` job runs on the default branch after another workflow finished, often one of a
 * fork's pull request: what it is about is that other run. A fork's branch is named `owner:branch`,
 * since its `main` isn't this repository's, unless the pull request says whose it is.
 */
function workflowRun(event: unknown): Omit<detectCi.Context, 'provider'> {
  const run = field(event, 'workflow_run')
  // That run borrowed the default branch's commit itself, so it doesn't say what it was about.
  if (BORROWING_EVENTS.has(str(field(run, 'event')) ?? '')) return {}
  const headRepo = field(run, 'head_repository')
  const repo = field(event, 'repository')
  const headName = str(field(headRepo, 'full_name'))
  const repoName = str(field(repo, 'full_name'))
  // GitHub lists no pull requests for a fork's run.
  const listed = field(run, 'pull_requests')
  const pr: unknown = Array.isArray(listed) ? listed[0] : undefined
  const prNumber = num(field(pr, 'number'))
  const branch = str(field(run, 'head_branch'))
  // A deleted fork has no repository left: not this one either way.
  const fromFork = headName === undefined || headName !== repoName
  const ofPullRequest = str(field(run, 'event'))?.startsWith('pull_request') ?? true
  const isDefault = branch === (str(field(repo, 'default_branch')) ?? branch)
  const foreign = prNumber === undefined && (fromFork || (ofPullRequest && isDefault))
  const owner = str(field(field(headRepo, 'owner'), 'login')) ?? headName?.split('/')[0] ?? 'fork'
  return {
    commitSha: str(field(run, 'head_sha')),
    branch: branch && foreign ? `${owner}:${branch}` : branch,
    prNumber,
    commitTitle: firstLine(str(field(field(run, 'head_commit'), 'message'))),
    baseBranch: str(field(field(pr, 'base'), 'ref')),
    fromFork,
  }
}

function borrowedCommit(env: Env): NonNullable<detectCi.Context['borrowed']> {
  return {
    ...(env.GITHUB_SHA ? { sha: env.GITHUB_SHA } : {}),
    ...(env.GITHUB_REF_NAME ? { branch: env.GITHUB_REF_NAME } : {}),
  }
}

function github(env: Env, readJson: ReadJson, provider: 'github' | 'gitea'): detectCi.Context {
  const jobUrl =
    env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID
      ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
      : undefined
  const eventName = env.GITHUB_EVENT_NAME ?? ''
  const event =
    env.GITHUB_EVENT_PATH && READ_EVENTS.has(eventName)
      ? readJson(env.GITHUB_EVENT_PATH)
      : undefined
  if (event !== undefined && PULL_REQUEST_EVENTS.has(eventName)) {
    const pr = field(event, 'pull_request')
    const head = field(pr, 'head')
    const base = field(pr, 'base')
    const headRepo = str(field(field(head, 'repo'), 'full_name'))
    const baseRepo = str(field(field(base, 'repo'), 'full_name'))
    return {
      provider,
      // GITHUB_SHA is the synthetic merge commit on PR events; the head SHA is what was pushed.
      commitSha: str(field(head, 'sha')) ?? env.GITHUB_SHA,
      branch: str(field(head, 'ref')) ?? env.GITHUB_HEAD_REF,
      prNumber: num(field(pr, 'number')),
      prTitle: firstLine(str(field(pr, 'title'))),
      baseBranch: str(field(base, 'ref')) ?? env.GITHUB_BASE_REF,
      // The repository of a fork deleted since is sent as null.
      fromFork:
        baseRepo && (headRepo || field(head, 'repo') === null) ? headRepo !== baseRepo : undefined,
      jobUrl,
    }
  }
  if (event !== undefined && eventName === 'workflow_run') {
    return { provider, ...workflowRun(event), jobUrl, borrowed: borrowedCommit(env) }
  }
  if (event !== undefined && eventName === 'merge_group') {
    const group = field(event, 'merge_group')
    const headRef = stripRef(str(field(group, 'head_ref'))) ?? env.GITHUB_REF_NAME
    return {
      provider,
      commitSha: str(field(group, 'head_sha')) ?? env.GITHUB_SHA,
      branch: headRef,
      // gh-readonly-queue/<base>/pr-<number>-<base sha>: the last pull request of the group.
      prNumber: num(headRef?.match(/\/pr-(\d+)-[0-9a-f]+$/)?.[1]),
      commitTitle: firstLine(str(field(field(group, 'head_commit'), 'message'))),
      baseBranch: stripRef(str(field(group, 'base_ref'))),
      jobUrl,
    }
  }
  if (BORROWING_EVENTS.has(eventName)) {
    const issue = field(event, 'issue')
    return {
      provider,
      // A comment on a pull request: its number is known, its commit is whatever was checked out.
      prNumber: field(issue, 'pull_request') ? num(field(issue, 'number')) : undefined,
      prTitle: field(issue, 'pull_request') ? firstLine(str(field(issue, 'title'))) : undefined,
      jobUrl,
      borrowed: borrowedCommit(env),
    }
  }
  return {
    provider,
    commitSha: env.GITHUB_SHA,
    branch: env.GITHUB_REF_TYPE === 'branch' ? env.GITHUB_REF_NAME : undefined,
    jobUrl,
  }
}

function gitlab(env: Env): detectCi.Context {
  if (env.CI_MERGE_REQUEST_IID) {
    return {
      provider: 'gitlab',
      commitSha: nonEmpty(env.CI_MERGE_REQUEST_SOURCE_BRANCH_SHA) ?? env.CI_COMMIT_SHA,
      branch: env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME,
      prNumber: num(env.CI_MERGE_REQUEST_IID),
      prTitle: firstLine(env.CI_MERGE_REQUEST_TITLE),
      baseBranch: env.CI_MERGE_REQUEST_TARGET_BRANCH_NAME,
      fromFork:
        env.CI_MERGE_REQUEST_SOURCE_PROJECT_ID && env.CI_MERGE_REQUEST_PROJECT_ID
          ? env.CI_MERGE_REQUEST_SOURCE_PROJECT_ID !== env.CI_MERGE_REQUEST_PROJECT_ID
          : undefined,
      jobUrl: env.CI_JOB_URL,
    }
  }
  return {
    provider: 'gitlab',
    commitSha: env.CI_COMMIT_SHA,
    commitTitle: firstLine(env.CI_COMMIT_TITLE),
    branch: env.CI_COMMIT_BRANCH,
    jobUrl: env.CI_JOB_URL,
  }
}

function bitbucket(env: Env): detectCi.Context {
  return {
    provider: 'bitbucket',
    commitSha: env.BITBUCKET_COMMIT,
    branch: env.BITBUCKET_BRANCH,
    prNumber: num(env.BITBUCKET_PR_ID),
    baseBranch: env.BITBUCKET_PR_DESTINATION_BRANCH,
    jobUrl: env.BITBUCKET_GIT_HTTP_ORIGIN
      ? `${env.BITBUCKET_GIT_HTTP_ORIGIN}/addon/pipelines/home#!/results/${env.BITBUCKET_BUILD_NUMBER}`
      : undefined,
  }
}

function circleci(env: Env): detectCi.Context {
  return {
    provider: 'circleci',
    commitSha: env.CIRCLE_SHA1,
    branch: env.CIRCLE_BRANCH,
    prNumber: num(env.CIRCLE_PULL_REQUEST?.match(/\/(\d+)$/)?.[1]),
    // Set only for the pull requests of forks.
    ...(env.CIRCLE_PR_NUMBER ? { fromFork: true } : {}),
    jobUrl: env.CIRCLE_BUILD_URL,
  }
}

function buildkite(env: Env): detectCi.Context {
  const pr = env.BUILDKITE_PULL_REQUEST
  return {
    provider: 'buildkite',
    commitSha: env.BUILDKITE_COMMIT,
    commitTitle: firstLine(env.BUILDKITE_MESSAGE),
    branch: env.BUILDKITE_BRANCH,
    prNumber: pr && pr !== 'false' ? num(pr) : undefined,
    baseBranch: pr && pr !== 'false' ? nonEmpty(env.BUILDKITE_PULL_REQUEST_BASE_BRANCH) : undefined,
    ...(pr && pr !== 'false' && env.BUILDKITE_PULL_REQUEST_REPO && env.BUILDKITE_REPO
      ? {
          fromFork:
            repositoryPath(env.BUILDKITE_PULL_REQUEST_REPO) !== repositoryPath(env.BUILDKITE_REPO),
        }
      : {}),
    jobUrl: env.BUILDKITE_BUILD_URL,
  }
}

function jenkins(env: Env): detectCi.Context {
  const isPr = Boolean(env.CHANGE_ID)
  return {
    provider: 'jenkins',
    commitSha: env.GIT_COMMIT,
    // Multibranch PR jobs set BRANCH_NAME to "PR-12"; the real branch is CHANGE_BRANCH.
    branch: isPr
      ? env.CHANGE_BRANCH
      : (env.BRANCH_NAME ?? env.GIT_BRANCH?.replace(/^origin\//, '')),
    prNumber: num(env.CHANGE_ID),
    prTitle: firstLine(env.CHANGE_TITLE),
    baseBranch: isPr ? env.CHANGE_TARGET : undefined,
    // Set only for the pull requests of forks.
    ...(isPr && env.CHANGE_FORK ? { fromFork: true } : {}),
    jobUrl: env.BUILD_URL,
  }
}

function azure(env: Env): detectCi.Context {
  const pr = num(env.SYSTEM_PULLREQUEST_PULLREQUESTNUMBER ?? env.SYSTEM_PULLREQUEST_PULLREQUESTID)
  const jobUrl =
    env.SYSTEM_COLLECTIONURI && env.SYSTEM_TEAMPROJECT && env.BUILD_BUILDID
      ? `${env.SYSTEM_COLLECTIONURI}${env.SYSTEM_TEAMPROJECT}/_build/results?buildId=${env.BUILD_BUILDID}`
      : undefined
  if (pr) {
    return {
      provider: 'azure',
      commitSha: env.SYSTEM_PULLREQUEST_SOURCECOMMITID ?? env.BUILD_SOURCEVERSION,
      branch: stripRef(env.SYSTEM_PULLREQUEST_SOURCEBRANCH),
      prNumber: pr,
      baseBranch: stripRef(env.SYSTEM_PULLREQUEST_TARGETBRANCH),
      fromFork: env.SYSTEM_PULLREQUEST_ISFORK
        ? env.SYSTEM_PULLREQUEST_ISFORK === 'True'
        : undefined,
      jobUrl,
    }
  }
  return {
    provider: 'azure',
    commitSha: env.BUILD_SOURCEVERSION,
    commitTitle: firstLine(env.BUILD_SOURCEVERSIONMESSAGE),
    branch: stripRef(env.BUILD_SOURCEBRANCH),
    jobUrl,
  }
}

function makeAuthor(
  login: string | undefined,
  extra: { email?: string | undefined; provider?: string; providerId?: string | undefined } = {},
): detectCi.Author | undefined {
  return login
    ? {
        login,
        ...(extra.email ? { email: extra.email } : {}),
        ...(extra.provider && extra.providerId
          ? { provider: extra.provider, providerId: extra.providerId }
          : {}),
      }
    : undefined
}

/** Each CI's own variable for who started the run; the first one that is set wins. */
function detectAuthor(
  provider: detectCi.Context['provider'],
  env: Env,
): detectCi.Author | undefined {
  const pick = (...names: string[]) => names.map((n) => nonEmpty(env[n])).find((v) => v)
  switch (provider) {
    case 'github':
      return makeAuthor(pick('GITHUB_ACTOR'), {
        provider: 'github',
        providerId: pick('GITHUB_ACTOR_ID'),
      })
    case 'gitea':
      return makeAuthor(pick('GITHUB_ACTOR', 'GITEA_ACTOR'))
    case 'gitlab':
      return makeAuthor(pick('GITLAB_USER_LOGIN'), {
        email: pick('GITLAB_USER_EMAIL'),
        provider: 'gitlab',
        providerId: pick('GITLAB_USER_ID'),
      })
    case 'bitbucket':
      return makeAuthor(pick('BITBUCKET_STEP_TRIGGERER_UUID'))
    case 'circleci':
      return makeAuthor(pick('CIRCLE_USERNAME'))
    case 'buildkite':
      return makeAuthor(pick('BUILDKITE_BUILD_AUTHOR', 'BUILDKITE_BUILD_CREATOR'), {
        email: pick('BUILDKITE_BUILD_AUTHOR_EMAIL', 'BUILDKITE_BUILD_CREATOR_EMAIL'),
      })
    case 'azure':
      return makeAuthor(pick('BUILD_REQUESTEDFOR'), { email: pick('BUILD_REQUESTEDFOREMAIL') })
    default:
      return undefined
  }
}

/** `CIRCI_*` variables win over anything detected, for CIs we don't know or odd setups. */
function applyOverrides(ctx: detectCi.Context, env: Env): detectCi.Context {
  const author = nonEmpty(env.CIRCI_AUTHOR)
  const commitSha = nonEmpty(env.CIRCI_COMMIT) ?? ctx.commitSha
  const prNumber = num(env.CIRCI_PR_NUMBER) ?? ctx.prNumber
  return {
    ...ctx,
    commitSha,
    branch: nonEmpty(env.CIRCI_BRANCH) ?? ctx.branch,
    prNumber,
    // The CI's titles are about the commit and pull request it named itself.
    prTitle: prNumber === ctx.prNumber ? ctx.prTitle : undefined,
    commitTitle: commitSha === ctx.commitSha ? ctx.commitTitle : undefined,
    baseBranch: nonEmpty(env.CIRCI_BASE_BRANCH) ?? ctx.baseBranch,
    ...(author ? { author: { login: author } } : {}),
  }
}

function field(obj: unknown, key: string): unknown {
  if (typeof obj !== 'object' || obj === null) return undefined
  const value: unknown = Reflect.get(obj, key)
  return value
}
function str(v: unknown): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined
}
/** A title's line, cut to what the server could keep (it cleans and limits it again). */
function firstLine(text: string | undefined): string | undefined {
  return nonEmpty(text?.trim().split(/[\r\n]/, 1)[0])?.slice(0, 1000)
}
function num(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : NaN
  return Number.isInteger(n) && n > 0 ? n : undefined
}
function nonEmpty(v: string | undefined): string | undefined {
  return v === undefined || v.trim() === '' ? undefined : v.trim()
}

/** `owner/name` of a clone URL, so `git@host:o/n.git` and `https://host/o/n` compare equal. */
function repositoryPath(url: string): string {
  return url
    .replace(/^[a-z+]+:\/\/[^/]+\//i, '')
    .replace(/^[^/]*:/, '')
    .replace(/(\.git)?\/*$/, '')
    .toLowerCase()
}

function stripRef(ref: string | undefined): string | undefined {
  return ref?.replace(/^refs\/heads\//, '')
}
