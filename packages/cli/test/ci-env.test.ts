import { describe, expect, it } from 'vitest'

import { ciRunId, detectCi, mergeResultSha, withheldSecrets } from '#src/ci-env.ts'

const noFile = () => {
  throw new Error('no event file')
}

const githubEvent = (eventName: string, event: object) =>
  detectCi(
    { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: eventName, GITHUB_EVENT_PATH: '/e' },
    () => event,
  )

const titles = (vars: Record<string, string>) => {
  const { prTitle, commitTitle } = detectCi(vars, noFile)
  return [prTitle, commitTitle]
}

describe('detectCi', () => {
  it('GitHub pull_request: uses the PR head SHA, not the merge commit', () => {
    const event = {
      pull_request: {
        number: 42,
        head: { sha: 'feedface1', ref: 'feature/login', repo: { full_name: 'alice/app' } },
        base: { ref: 'main', repo: { full_name: 'acme/app' } },
      },
    }
    const ctx = detectCi(
      {
        GITHUB_ACTIONS: 'true',
        GITHUB_EVENT_NAME: 'pull_request',
        GITHUB_EVENT_PATH: '/event.json',
        GITHUB_SHA: 'merge0000',
        GITHUB_SERVER_URL: 'https://github.com',
        GITHUB_REPOSITORY: 'acme/app',
        GITHUB_RUN_ID: '99',
      },
      (p) => (p === '/event.json' ? event : noFile()),
    )
    expect(ctx).toEqual({
      provider: 'github',
      commitSha: 'feedface1',
      branch: 'feature/login',
      prNumber: 42,
      baseBranch: 'main',
      fromFork: true,
      jobUrl: 'https://github.com/acme/app/actions/runs/99',
    })
  })

  it('takes titles from each CI that has them, one line each', () => {
    const pull = { number: 4, title: ' New home ' }
    expect(githubEvent('pull_request', { pull_request: pull }).prTitle).toBe('New home')
    expect(githubEvent('issue_comment', { issue: { ...pull, pull_request: {} } }).prTitle).toBe(
      'New home',
    )
    expect(githubEvent('issue_comment', { issue: pull }).prTitle).toBeUndefined()
    const run = { head_sha: 'a', head_commit: { message: 'Fix it\n\nWhy' } }
    expect(githubEvent('workflow_run', { workflow_run: run }).commitTitle).toBe('Fix it')
    const mr = { CI_MERGE_REQUEST_IID: '4', CI_MERGE_REQUEST_TITLE: 'MR' }
    // The commit of a merge request pipeline can be one GitLab made: its title is left out.
    expect(titles({ GITLAB_CI: 'true', ...mr, CI_COMMIT_TITLE: 'Merge' })).toEqual([
      'MR',
      undefined,
    ])
    expect(titles({ GITLAB_CI: 'true', CI_COMMIT_TITLE: 'c' })).toEqual([undefined, 'c'])
    expect(titles({ BUILDKITE: 'true', BUILDKITE_MESSAGE: 'c\nd' })).toEqual([undefined, 'c'])
    expect(titles({ JENKINS_URL: 'x', CHANGE_ID: '4', CHANGE_TITLE: 'PR' })).toEqual([
      'PR',
      undefined,
    ])
    expect(titles({ TF_BUILD: 'True', BUILD_SOURCEVERSIONMESSAGE: 'c' })).toEqual([undefined, 'c'])
  })

  it('drops titles that are about another commit or pull request than the one named', () => {
    const gitlab = {
      GITLAB_CI: 'true',
      CI_COMMIT_SHA: 'abc1234',
      CI_COMMIT_TITLE: 'c',
      CIRCI_COMMIT: 'def5678',
    }
    expect(detectCi(gitlab, noFile).commitTitle).toBeUndefined()
    const mr = { ...gitlab, CI_MERGE_REQUEST_IID: '4', CI_MERGE_REQUEST_TITLE: 'MR' }
    expect(detectCi(mr, noFile).prTitle).toBe('MR')
    expect(detectCi({ ...mr, CIRCI_PR_NUMBER: '5' }, noFile).prTitle).toBeUndefined()
  })

  it('GitHub push to a branch', () => {
    expect(
      detectCi(
        {
          GITHUB_ACTIONS: 'true',
          GITHUB_EVENT_NAME: 'push',
          GITHUB_SHA: 'abc1234',
          GITHUB_REF_TYPE: 'branch',
          GITHUB_REF_NAME: 'main',
        },
        noFile,
      ),
    ).toEqual({ provider: 'github', commitSha: 'abc1234', branch: 'main' })
  })

  it('GitHub tag push has no branch', () => {
    expect(
      detectCi(
        {
          GITHUB_ACTIONS: 'true',
          GITHUB_SHA: 'abc1234',
          GITHUB_REF_TYPE: 'tag',
          GITHUB_REF_NAME: 'v1.0',
        },
        noFile,
      ),
    ).toEqual({ provider: 'github', commitSha: 'abc1234' })
  })

  it('Gitea/Forgejo Actions reuse GitHub variables', () => {
    expect(
      detectCi(
        {
          GITHUB_ACTIONS: 'true',
          GITEA_ACTIONS: 'true',
          GITHUB_SHA: 'abc1234',
          GITHUB_REF_TYPE: 'branch',
          GITHUB_REF_NAME: 'dev',
        },
        noFile,
      ),
    ).toMatchObject({ provider: 'gitea', branch: 'dev' })
  })

  it('GitLab merge request pipeline from a fork', () => {
    expect(
      detectCi(
        {
          GITLAB_CI: 'true',
          CI_COMMIT_SHA: 'merged000',
          CI_MERGE_REQUEST_IID: '7',
          CI_MERGE_REQUEST_SOURCE_BRANCH_SHA: 'source111',
          CI_MERGE_REQUEST_SOURCE_BRANCH_NAME: 'fix',
          CI_MERGE_REQUEST_TARGET_BRANCH_NAME: 'main',
          CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '2',
          CI_MERGE_REQUEST_PROJECT_ID: '1',
          CI_JOB_URL: 'https://gitlab.example/job/5',
        },
        noFile,
      ),
    ).toEqual({
      provider: 'gitlab',
      commitSha: 'source111',
      branch: 'fix',
      prNumber: 7,
      baseBranch: 'main',
      fromFork: true,
      jobUrl: 'https://gitlab.example/job/5',
    })
  })

  it('GitLab MR pipeline without merged results falls back to CI_COMMIT_SHA', () => {
    expect(
      detectCi(
        {
          GITLAB_CI: 'true',
          CI_COMMIT_SHA: 'abc1234',
          CI_MERGE_REQUEST_IID: '3',
          CI_MERGE_REQUEST_SOURCE_BRANCH_SHA: '',
        },
        noFile,
      ),
    ).toMatchObject({ commitSha: 'abc1234', prNumber: 3 })
  })

  it('GitLab branch pipeline', () => {
    expect(
      detectCi({ GITLAB_CI: 'true', CI_COMMIT_SHA: 'abc1234', CI_COMMIT_BRANCH: 'main' }, noFile),
    ).toEqual({
      provider: 'gitlab',
      commitSha: 'abc1234',
      branch: 'main',
    })
  })

  it('Bitbucket pull request', () => {
    expect(
      detectCi(
        {
          BITBUCKET_BUILD_NUMBER: '12',
          BITBUCKET_COMMIT: 'abc1234',
          BITBUCKET_BRANCH: 'fix',
          BITBUCKET_PR_ID: '5',
          BITBUCKET_PR_DESTINATION_BRANCH: 'main',
        },
        noFile,
      ),
    ).toEqual({
      provider: 'bitbucket',
      commitSha: 'abc1234',
      branch: 'fix',
      prNumber: 5,
      baseBranch: 'main',
    })
  })

  it('CircleCI reads the PR number from the PR URL', () => {
    expect(
      detectCi(
        {
          CIRCLECI: 'true',
          CIRCLE_SHA1: 'abc1234',
          CIRCLE_BRANCH: 'fix',
          CIRCLE_PULL_REQUEST: 'https://github.com/acme/app/pull/31',
        },
        noFile,
      ),
    ).toMatchObject({ provider: 'circleci', prNumber: 31 })
  })

  it('Buildkite treats "false" as no PR', () => {
    expect(
      detectCi(
        {
          BUILDKITE: 'true',
          BUILDKITE_COMMIT: 'abc1234',
          BUILDKITE_BRANCH: 'main',
          BUILDKITE_PULL_REQUEST: 'false',
        },
        noFile,
      ),
    ).toEqual({ provider: 'buildkite', commitSha: 'abc1234', branch: 'main' })
  })

  it('Jenkins multibranch PR uses CHANGE_BRANCH, not "PR-12"', () => {
    expect(
      detectCi(
        {
          JENKINS_URL: 'https://ci',
          GIT_COMMIT: 'abc1234',
          BRANCH_NAME: 'PR-12',
          CHANGE_ID: '12',
          CHANGE_BRANCH: 'fix',
          CHANGE_TARGET: 'main',
        },
        noFile,
      ),
    ).toMatchObject({ provider: 'jenkins', branch: 'fix', prNumber: 12, baseBranch: 'main' })
  })

  it('Jenkins strips origin/ from GIT_BRANCH', () => {
    expect(
      detectCi(
        { JENKINS_URL: 'https://ci', GIT_COMMIT: 'abc1234', GIT_BRANCH: 'origin/main' },
        noFile,
      ),
    ).toMatchObject({
      branch: 'main',
    })
  })

  it('Azure Pipelines pull request', () => {
    expect(
      detectCi(
        {
          TF_BUILD: 'True',
          BUILD_SOURCEVERSION: 'merge0000',
          SYSTEM_PULLREQUEST_PULLREQUESTNUMBER: '9',
          SYSTEM_PULLREQUEST_SOURCECOMMITID: 'abc1234',
          SYSTEM_PULLREQUEST_SOURCEBRANCH: 'refs/heads/fix',
          SYSTEM_PULLREQUEST_TARGETBRANCH: 'refs/heads/main',
          SYSTEM_PULLREQUEST_ISFORK: 'False',
        },
        noFile,
      ),
    ).toMatchObject({
      provider: 'azure',
      commitSha: 'abc1234',
      branch: 'fix',
      baseBranch: 'main',
      prNumber: 9,
      fromFork: false,
    })
  })

  it('CIRCI_* overrides win, for unknown CIs', () => {
    expect(
      detectCi(
        {
          GITLAB_CI: 'true',
          CI_COMMIT_SHA: 'abc1234',
          CI_COMMIT_BRANCH: 'main',
          CIRCI_BRANCH: 'release',
          CIRCI_PR_NUMBER: '4',
          CIRCI_BASE_BRANCH: 'main',
        },
        noFile,
      ),
    ).toMatchObject({ commitSha: 'abc1234', branch: 'release', prNumber: 4, baseBranch: 'main' })
    expect(detectCi({ CIRCI_COMMIT: 'abc1234', CIRCI_BRANCH: 'x' }, noFile)).toEqual({
      provider: 'local',
      commitSha: 'abc1234',
      branch: 'x',
    })
  })
})

describe('ciRunId', () => {
  it('is shared by the jobs of one run, and changes when a run is re-attempted', () => {
    expect(ciRunId({ GITHUB_RUN_ID: '55', GITHUB_RUN_ATTEMPT: '1' })).toBe('55-1')
    expect(ciRunId({ GITHUB_RUN_ID: '55', GITHUB_RUN_ATTEMPT: '2' })).toBe('55-2')
    expect(ciRunId({ CI_PIPELINE_ID: '77' })).toBe('77')
    expect(ciRunId({ BUILDKITE_BUILD_ID: 'abc' })).toBe('abc')
  })

  it('lets the user choose, and says nothing when the CI is unknown', () => {
    expect(
      ciRunId({ CIRCI_PARALLEL_NONCE: 'mine', GITHUB_RUN_ID: '55', GITHUB_RUN_ATTEMPT: '1' }),
    ).toBe('mine')
    expect(ciRunId({})).toBeUndefined()
  })
})

const noEvent = () => noFile()

/** The environment of a job GitHub runs on the default branch's latest commit. */
const onMain = (name: string) => ({
  GITHUB_ACTIONS: 'true',
  GITHUB_EVENT_NAME: name,
  GITHUB_EVENT_PATH: '/event.json',
  GITHUB_SHA: 'main0000',
  GITHUB_REF_TYPE: 'branch',
  GITHUB_REF_NAME: 'main',
})

describe('detectCi on GitHub events that run on the default branch', () => {
  const repository = { full_name: 'acme/app', default_branch: 'main' }
  const fork = { full_name: 'alice/app', owner: { login: 'alice' } }
  const workflowRun = (run: object) =>
    detectCi(onMain('workflow_run'), () => ({
      repository,
      workflow_run: { event: 'pull_request', head_sha: 'feedface1', pull_requests: [], ...run },
    }))

  it('workflow_run: takes the commit, branch and repository of the other run', () => {
    expect(workflowRun({ head_branch: 'main', head_repository: fork })).toMatchObject({
      commitSha: 'feedface1',
      branch: 'alice:main',
      fromFork: true,
    })
    // A fork that was deleted since.
    expect(workflowRun({ head_branch: 'main', head_repository: null })).toMatchObject({
      branch: 'fork:main',
      fromFork: true,
    })
  })

  it('workflow_run: knows the pull request of a branch of the same repository', () => {
    const ctx = workflowRun({
      head_branch: 'fix',
      head_repository: { full_name: 'acme/app' },
      pull_requests: [{ number: 7, base: { ref: 'release' } }],
    })
    expect(ctx).toMatchObject({
      commitSha: 'feedface1',
      branch: 'fix',
      prNumber: 7,
      baseBranch: 'release',
      fromFork: false,
    })
  })

  it('workflow_run after a push to main is still a build of main', () => {
    const ctx = workflowRun({
      event: 'push',
      head_branch: 'main',
      head_repository: { full_name: 'acme/app' },
    })
    expect(ctx).toMatchObject({ commitSha: 'feedface1', branch: 'main', fromFork: false })
  })

  it('workflow_run after a workflow that borrowed the commit too claims neither', () => {
    const ctx = workflowRun({
      event: 'workflow_run',
      head_branch: 'main',
      head_repository: { full_name: 'acme/app' },
    })
    expect(ctx).toMatchObject({ borrowed: { sha: 'main0000', branch: 'main' } })
    expect(ctx.commitSha).toBeUndefined()
    expect(ctx.branch).toBeUndefined()
  })

  it('issue_comment: knows the pull request, and claims neither the commit nor the branch', () => {
    const event = { repository, issue: { number: 7, pull_request: { url: 'x' } } }
    const ctx = detectCi(onMain('issue_comment'), () => event)
    expect(ctx).toMatchObject({ prNumber: 7, borrowed: { sha: 'main0000', branch: 'main' } })
    expect(ctx.commitSha).toBeUndefined()
    expect(ctx.branch).toBeUndefined()
  })

  it('schedule and workflow_dispatch are about the branch they run on', () => {
    for (const name of ['schedule', 'workflow_dispatch', 'push']) {
      const ctx = detectCi(onMain(name), noFile)
      expect(ctx).toMatchObject({ commitSha: 'main0000', branch: 'main' })
    }
  })

  it('merge_group: has the pull request and the branch the queue targets', () => {
    const queue = 'gh-readonly-queue/release/2.0/pr-42-0123456789abcdef0123456789abcdef01234567'
    const event = {
      merge_group: {
        head_sha: 'queue111',
        head_ref: `refs/heads/${queue}`,
        base_ref: 'refs/heads/release/2.0',
      },
    }
    const env = { ...onMain('merge_group'), GITHUB_SHA: 'queue111', GITHUB_REF_NAME: queue }
    expect(detectCi(env, () => event)).toMatchObject({
      commitSha: 'queue111',
      branch: queue,
      prNumber: 42,
      baseBranch: 'release/2.0',
    })
  })
})

describe('detectCi on a pull request from a fork', () => {
  it.each([
    ['a fork', { full_name: 'alice/app' }, true],
    ['a fork deleted since', null, true],
    ['the same repository', { full_name: 'acme/app' }, false],
    ['an event that does not say', undefined, undefined],
  ])('GitHub: %s', (_name, repo, fromFork) => {
    const event = {
      pull_request: { number: 7, head: { repo }, base: { repo: { full_name: 'acme/app' } } },
    }
    expect(detectCi(onMain('pull_request'), () => event).fromFork).toBe(fromFork)
  })

  const pr = {
    BUILDKITE: 'true',
    BUILDKITE_PULL_REQUEST: '7',
    BUILDKITE_REPO: 'git@h.io:a/app.git',
  }
  it.each([
    ['CircleCI', { CIRCLECI: 'true', CIRCLE_PR_NUMBER: '7' }, true],
    ['Jenkins', { JENKINS_URL: 'http://j', CHANGE_ID: '7', CHANGE_FORK: 'alice' }, true],
    ['Buildkite', { ...pr, BUILDKITE_PULL_REQUEST_REPO: 'https://h.io/alice/app.git' }, true],
    [
      'Buildkite, same repository',
      { ...pr, BUILDKITE_PULL_REQUEST_REPO: 'https://h.io/a/app' },
      false,
    ],
  ])('%s', (_name, env, fromFork) => {
    expect(detectCi(env, noEvent).fromFork).toBe(fromFork)
  })
})

describe('withheldSecrets', () => {
  const fork = {
    repository: { full_name: 'acme/app', fork: false },
    pull_request: {
      head: { repo: { full_name: 'alice/app' } },
      base: { repo: { full_name: 'acme/app' } },
    },
    workflow_run: { event: 'pull_request', head_repository: { full_name: 'alice/app' } },
  }
  const reason = (name: string, event: object = fork, env = {}) =>
    withheldSecrets({ ...onMain(name), ...env }, () => event)

  it("excuses a fork's pull request only from the events that keep secrets from it", () => {
    for (const name of ['pull_request', 'pull_request_review', 'pull_request_review_comment']) {
      expect(reason(name)).toMatch(/comes from a fork/)
    }
    // These have the secrets: without a token, the setup is wrong.
    expect(reason('workflow_run')).toBeUndefined()
    expect(reason('pull_request_target')).toBeUndefined()
  })

  it('excuses Dependabot from the same events and its pushes', () => {
    const own = { repository: { fork: false } }
    const bot = { GITHUB_ACTOR: 'dependabot[bot]' }
    expect(reason('push', own, bot)).toMatch(/Dependabot/)
    expect(reason('workflow_run', own, bot)).toBeUndefined()
  })

  it("excuses a push in someone's own fork, not one in the project itself", () => {
    expect(reason('push', { repository: { full_name: 'jane/app', fork: true } })).toMatch(
      /this repository is a fork/,
    )
    expect(reason('push', { repository: { full_name: 'acme/app', fork: false } })).toBeUndefined()
  })
})

describe('detectCi author', () => {
  it.each([
    [
      'github',
      { GITHUB_ACTIONS: 'true', GITHUB_ACTOR: 'octocat', GITHUB_ACTOR_ID: '583231' },
      { login: 'octocat', provider: 'github', providerId: '583231' },
    ],
    [
      'gitlab',
      {
        GITLAB_CI: 'true',
        GITLAB_USER_LOGIN: 'ann',
        GITLAB_USER_EMAIL: 'ann@acme.test',
        GITLAB_USER_ID: '12',
      },
      { login: 'ann', email: 'ann@acme.test', provider: 'gitlab', providerId: '12' },
    ],
    [
      'bitbucket',
      { BITBUCKET_BUILD_NUMBER: '5', BITBUCKET_STEP_TRIGGERER_UUID: '{abc-123}' },
      { login: '{abc-123}' },
    ],
    ['circleci', { CIRCLECI: 'true', CIRCLE_USERNAME: 'bob' }, { login: 'bob' }],
    [
      'buildkite',
      {
        BUILDKITE: 'true',
        BUILDKITE_BUILD_AUTHOR: 'Cy',
        BUILDKITE_BUILD_AUTHOR_EMAIL: 'cy@acme.test',
      },
      { login: 'Cy', email: 'cy@acme.test' },
    ],
    [
      'azure',
      { TF_BUILD: 'True', BUILD_REQUESTEDFOR: 'Di', BUILD_REQUESTEDFOREMAIL: 'di@acme.test' },
      { login: 'Di', email: 'di@acme.test' },
    ],
  ])('%s', (_name, env, author) => {
    expect(detectCi(env, noEvent).author).toEqual(author)
  })

  it('has no author when the CI names nobody, and CIRCI_AUTHOR wins over the CI', () => {
    expect(detectCi({ GITHUB_ACTIONS: 'true' }, noEvent).author).toBeUndefined()
    expect(detectCi({}, noEvent).author).toBeUndefined()
    const env = { GITLAB_CI: 'true', GITLAB_USER_LOGIN: 'ann', CIRCI_AUTHOR: 'zed' }
    expect(detectCi(env, noEvent).author).toEqual({ login: 'zed' })
  })
})

describe('mergeResultSha', () => {
  it('is the commit GitHub and GitLab made by merging the pull request, when they did', () => {
    const github = { GITHUB_ACTIONS: 'true', GITHUB_SHA: 'merge00' }
    expect(mergeResultSha({ ...github, GITHUB_EVENT_NAME: 'pull_request' })).toBe('merge00')
    // Runs on the base branch's own commit.
    expect(mergeResultSha({ ...github, GITHUB_EVENT_NAME: 'pull_request_target' })).toBeUndefined()
    const gitlab = { GITLAB_CI: 'true', CI_COMMIT_SHA: 'merge00' }
    for (const CI_MERGE_REQUEST_EVENT_TYPE of ['merged_result', 'merge_train']) {
      expect(mergeResultSha({ ...gitlab, CI_MERGE_REQUEST_EVENT_TYPE })).toBe('merge00')
    }
    expect(mergeResultSha({ ...gitlab, CI_MERGE_REQUEST_EVENT_TYPE: 'detached' })).toBeUndefined()
  })
})
