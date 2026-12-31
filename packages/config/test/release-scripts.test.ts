import { execFile } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

/**
 * The scripts that decide what a release publishes and when (scripts/, run by .github/workflows/release.yml
 * and .circleci/config.yml), run for real: on small git repositories made here, and against a fake GitHub.
 */
const scripts = join(import.meta.dirname, '../../../scripts')

interface Outcome {
  code: number
  out: string
}

function exec(
  file: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = {},
): Promise<Outcome> {
  // Only PATH: a git hook's GIT_DIR, or CI's own variables, must not reach the scripts.
  const own = { PATH: process.env['PATH'], GIT_CONFIG_GLOBAL: '/dev/null', ...env }
  return new Promise((resolve) => {
    execFile(file, args, { cwd, env: own }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === 'number' ? err.code : -1) : 0
      resolve({ code, out: stdout + stderr })
    })
  })
}

let template = ''
let dir = ''
let repo = ''

async function git(...args: string[]): Promise<string> {
  const user = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com']
  const { code, out } = await exec('git', [...user, ...args], repo)
  if (code !== 0) throw new Error(`git ${args.join(' ')}: ${out}`)
  return out.trim()
}

/** Commits these files (null deletes one) and returns the commit. */
async function commit(files: Record<string, string | null>): Promise<string> {
  for (const [path, text] of Object.entries(files)) {
    const file = join(repo, path)
    if (text === null) rmSync(file)
    else {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, text)
    }
  }
  await git('add', '-A')
  await git('commit', '-q', '-m', 'change')
  return git('rev-parse', 'HEAD')
}

const version = (v: string) => JSON.stringify({ version: v })
const SERVER = 'apps/server/package.json'
const CLI = 'packages/cli/package.json'

/** Each test's own copy of a repository on main, a clone of `origin`, with one commit that is pushed. */
function useRepository() {
  beforeAll(async () => {
    template = mkdtempSync(join(tmpdir(), 'circi-release-scripts-'))
    repo = join(template, 'repo')
    mkdirSync(repo)
    await git('init', '-q', '--bare', '-b', 'main', '../origin')
    await git('init', '-q', '-b', 'main')
    await git('remote', 'add', 'origin', '../origin')
    await commit({
      [SERVER]: version('0.2.0'),
      [CLI]: version('0.3.0'),
      '.changeset/README.md': 'About changesets',
    })
    await git('push', '-q', 'origin', 'main')
  })
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'circi-release-scripts-'))
    cpSync(template, dir, { recursive: true })
    repo = join(dir, 'repo')
  })
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })
  afterAll(() => {
    rmSync(template, { recursive: true, force: true })
  })
}

const plan = (...args: string[]) =>
  exec(process.execPath, [join(scripts, 'release-plan.mjs'), ...args], repo)
const checkTag = (ref: string) => plan('--check-tag', ref, '0.2.1')

describe('release-plan.mjs', () => {
  useRepository()
  const release = { [CLI]: version('0.3.1') }

  it('sees a release in a raised version with no changeset left', async () => {
    await commit(release)
    expect(await plan('HEAD^')).toEqual({ code: 0, out: 'release=true\n' })
  })

  it('sees no release in any other push', async () => {
    await commit({ 'README.md': 'Hello' })
    expect((await plan('HEAD^')).out).toBe('release=false\n')
    await commit({ 'packages/new/package.json': version('0.0.1') })
    expect((await plan('HEAD^')).out).toBe('release=false\n')
  })

  it('fails when a push brings a release and a later changeset', async () => {
    const before = await git('rev-parse', 'HEAD')
    const released = await commit(release)
    await commit({ '.changeset/fix.md': 'A fix' })
    const { code, out } = await plan(before)
    expect(code).toBe(1)
    expect(out).toContain('Merge the next Version Packages pull request')
    expect(out).not.toContain('release=')
    // The same follow-up in a push of its own is an ordinary one.
    expect(await plan(released)).toEqual({ code: 0, out: 'release=false\n' })
  })

  it('releases a push that brings a release and a later commit without a changeset', async () => {
    const before = await git('rev-parse', 'HEAD')
    await commit(release)
    await commit({ 'README.md': 'Hello' })
    expect((await plan(before)).out).toBe('release=true\n')
  })

  it('goes by the changesets alone when started by hand', async () => {
    expect((await plan('')).out).toBe('release=true\n')
    await commit({ '.changeset/fix.md': 'A fix' })
    expect(await plan('')).toMatchObject({ code: 1, out: expect.stringContaining('::error') })
  })

  /** What the script says about the release commit once `later` commits are on main. */
  async function superseded(...later: Record<string, string | null>[]): Promise<string> {
    const released = await commit(release)
    for (const files of later) {
      // oxlint-disable-next-line no-await-in-loop -- commits, one on top of the other
      await commit(files)
    }
    await git('push', '-q', 'origin', 'main')
    await git('fetch', '-q', 'origin')
    await git('checkout', '-q', released)
    return (await plan('--superseded')).out
  }

  it('is not superseded by a package added, removed or renamed on main', async () => {
    const added = { 'packages/new/package.json': version('9.0.0'), '.changeset/new.md': 'New' }
    expect(await superseded(added, { [SERVER]: null })).toBe('superseded=false\n')
  })

  it('is not superseded by raised versions that are not a release themselves', async () => {
    const later = { [CLI]: version('0.3.2'), '.changeset/late.md': 'Merged too late' }
    expect(await superseded(later)).toBe('superseded=false\n')
  })

  it('is superseded by a newer release, whatever was merged after it', async () => {
    const later = { [CLI]: version('0.3.10') }
    expect(await superseded(later, { '.changeset/fix.md': 'A fix' })).toBe('superseded=true\n')
  })

  it('takes a tag only on the commit of its release', async () => {
    const before = await git('rev-parse', 'HEAD')
    const released = await commit({ [SERVER]: version('0.2.1') })
    const later = await commit({ '.changeset/fix.md': 'A fix' })

    expect(await checkTag(released)).toEqual({ code: 0, out: '' })
    expect(await checkTag(before)).toMatchObject({
      code: 1,
      out: expect.stringContaining('another version'),
    })
    expect(await checkTag(later)).toMatchObject({
      code: 1,
      out: expect.stringContaining('unreleased changes'),
    })
    await git('checkout', '-q', released)
    expect(await checkTag(later)).toMatchObject({
      code: 1,
      out: expect.stringContaining('not this commit or an earlier one'),
    })
  })
})

const needed = async (branch: string) =>
  (await exec('bash', [join(scripts, 'e2e-needed.sh'), branch], repo)).code

describe('e2e-needed.sh', () => {
  useRepository()
  const [RUN, SKIP] = [0, 3]

  it('skips a branch that changes nothing the tests cover', async () => {
    await git('checkout', '-q', '-b', 'docs')
    await commit({ 'apps/web/src/page.tsx': '', 'README.md': 'Hello' })
    expect(await needed('docs')).toBe(SKIP)
    expect(await needed('main')).toBe(RUN)
    expect(await needed('changeset-release/main')).toBe(RUN)
  })

  it('runs for a branch that touches the server or deploy/', async () => {
    await git('checkout', '-q', '-b', 'deploy')
    await commit({ 'deploy/Caddyfile': '' })
    expect(await needed('deploy')).toBe(RUN)
  })

  it('runs for any branch at a commit of main, whose result a skip would hide', async () => {
    const older = await git('rev-parse', 'HEAD')
    await commit({ 'README.md': 'Hello' })
    await git('push', '-q', 'origin', 'main')
    expect(await needed('same-as-main')).toBe(RUN)
    await git('checkout', '-q', older)
    expect(await needed('older-main')).toBe(RUN)
  })

  it('runs for a release on any branch, even one of a package the tests do not use', async () => {
    await git('checkout', '-q', '-b', 'release')
    await commit({ 'packages/vitest/CHANGELOG.md': '0.4.2' })
    expect(await needed('release')).toBe(RUN)
  })

  it('runs when there is no main to compare with', async () => {
    await git('checkout', '-q', '-b', 'docs')
    await commit({ 'README.md': 'Hello' })
    await git('remote', 'set-url', 'origin', '../gone')
    expect(await needed('docs')).toBe(RUN)
  })
})

interface Status {
  context: string
  state: string
  target_url: string
  creator: { login: string }
}
const status = (job: string, state: string, run = '1', login = 'circleci-app[bot]'): Status => ({
  context: `ci/circleci: ${job}`,
  state,
  target_url: `https://circleci.test/${job}/${run}`,
  creator: { login },
})

/**
 * Runs the script against a GitHub that answers each poll with the next list (newest first, as
 * GitHub does), the last one from then on; null is an outage.
 */
async function wait(answers: (Status[] | null)[], env: NodeJS.ProcessEnv = {}) {
  let poll = 0
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '', 'http://localhost')
    const answer = answers[Math.min(poll, answers.length - 1)] ?? null
    const page = Number(url.searchParams.get('page'))
    const statuses = answer?.slice((page - 1) * 100, page * 100)
    if ((statuses?.length ?? 0) < 100) poll += 1
    response.statusCode = statuses ? 200 : 502
    response.end(JSON.stringify(statuses ?? 'Bad gateway'))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' ? address?.port : undefined
  try {
    return await exec(process.execPath, [join(scripts, 'wait-for-ci.mjs'), 'abc123'], scripts, {
      GITHUB_API_URL: `http://127.0.0.1:${port}`,
      GITHUB_REPOSITORY: 'cir-ci/repo',
      GH_TOKEN: 'token',
      CI_POLL_SECONDS: '0.02',
      ...env,
    })
  } finally {
    server.close()
  }
}

describe('wait-for-ci.mjs', () => {
  const JOBS = ['gate', 'native-diff', 'terraform', 'helm', 'e2e', 'compose-smoke']
  const green = JOBS.flatMap((job) => [status(job, 'success'), status(job, 'pending')])
  const without = (job: string) => green.filter((s) => s.context !== `ci/circleci: ${job}`)

  /** Gives up at the first poll, so a test needn't wait for the limits. */
  const NOW = { CI_TIMEOUT_MINUTES: '0' }

  it('passes once every job is green, through an outage and a slow job', async () => {
    const slow = [status('e2e', 'pending'), ...without('e2e')]
    const { code, out } = await wait([null, slow, green])
    expect(out).toContain('CircleCI is green for abc123.')
    expect(code).toBe(0)
  })

  it('stops at a red job, with its link', async () => {
    const { code, out } = await wait([[status('e2e', 'failure'), ...without('e2e')]])
    expect(code).toBe(1)
    expect(out).toContain('ci/circleci: e2e (https://circleci.test/e2e/1)')
  })

  it('stops when a job never starts, or does not finish in time', async () => {
    const missing = await wait([without('helm')], { CI_START_MINUTES: '0' })
    expect(missing).toMatchObject({
      code: 1,
      out: expect.stringContaining('never reported ci/circleci: helm'),
    })
    const unfinished = await wait([[status('e2e', 'pending'), ...without('e2e')]], NOW)
    expect(unfinished).toMatchObject({
      code: 1,
      out: expect.stringContaining("didn't finish within 0 minutes: ci/circleci: e2e"),
    })
    expect(unfinished.out).toContain('https://circleci.test/e2e/1')
    expect(unfinished.out).toContain('release from a newer commit on main instead')
  })

  it('takes a rerun over the red run before it', async () => {
    const rerun = [status('e2e', 'success', '2'), status('e2e', 'pending', '2')]
    const first = [status('e2e', 'failure'), status('e2e', 'pending')]
    expect((await wait([[...rerun, ...first, ...without('e2e')]])).code).toBe(0)
  })

  it('waits for a run that is still going behind a newer green one', async () => {
    const other = [status('e2e', 'success', 'other-branch'), status('e2e', 'pending')]
    const going = [...other, ...without('e2e')]
    expect(await wait([going], NOW)).toMatchObject({ code: 1 })
    expect((await wait([going, [status('e2e', 'failure'), ...going]])).code).toBe(1)
  })

  it('believes nobody but CircleCI, however many statuses there are', async () => {
    const forged = Array.from({ length: 120 }, (_, n) =>
      status('e2e', 'success', `${n}`, 'someone'),
    )
    const { code, out } = await wait([[...forged, ...without('e2e')]], NOW)
    expect(code).toBe(1)
    expect(out).toContain('never reported ci/circleci: e2e')
    expect((await wait([[...forged, ...green]])).code).toBe(0)
  })
})
