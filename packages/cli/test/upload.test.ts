import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { FakeCirci, type FakeCirciOptions } from '@circi/testing/hosts'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { UsageError } from '#src/errors.ts'
import { pollDelay, upload } from '#src/upload.ts'

let dir: string
let cwd: string
let fake: FakeCirci
// Every server a test started: a test that starts none (pollDelay) has nothing to stop.
let started: FakeCirci[] = []
let lines: string[]

beforeAll(async () => {
  // Not a git checkout, so the commit comes from the CI environment and there is no ancestry.
  cwd = await mkdtemp(join(tmpdir(), 'circi-cli-cwd-'))
  dir = join(cwd, 'shots')
  await mkdir(dir)
  await writeFile(join(dir, 'home.png'), 'one')
  await writeFile(join(dir, 'about.png'), 'two')
})
afterAll(async () => {
  await rm(cwd, { recursive: true, force: true })
})
beforeEach(() => {
  lines = []
})
afterEach(async () => {
  await Promise.all(started.map((s) => s.stop()))
  started = []
})

const env = {
  GITLAB_CI: 'true',
  CI_COMMIT_SHA: 'f'.repeat(40),
  CI_COMMIT_BRANCH: 'feature',
  CI_JOB_URL: 'https://gitlab.test/job/1',
  CIRCI_PARALLEL_NONCE: 'run-1',
}

async function run(options: Partial<upload.Options> = {}, server: FakeCirciOptions = {}) {
  fake = await new FakeCirci(server).start()
  started.push(fake)
  return upload({
    dir,
    apiUrl: fake.url,
    token: 'circi_t',
    cwd,
    env,
    fetch: false,
    pollIntervalMs: 5,
    log: (l) => void lines.push(l),
    ...options,
  })
}

/** The client's `fetch`, with the server answering every finalize with a conflict. */
function refusingFinalize(error: string): typeof fetch {
  return async (input, init) =>
    typeof input === 'string' && input.endsWith('/finalize')
      ? Response.json({ error }, { status: 409 })
      : fetch(input, init)
}

/** The server with this shard in and the other one arriving after `polls` status calls. */
function secondShardAfter(polls: number): typeof fetch {
  let polled = 0
  return async (input, init) => {
    const url = typeof input === 'string' ? input : ''
    const answer = await fetch(input, init)
    if (url.endsWith('/finalize')) {
      const body = Object(await answer.json())
      return Response.json({ ...body, complete: false, shardsReceived: 1, shardsTotal: 2 })
    }
    if (!url.endsWith('/status')) return answer
    polled += 1
    const body = Object(await answer.json())
    const waiting = polled <= polls
    return Response.json({
      ...body,
      build: { ...body.build, status: waiting ? 'uploading' : 'complete' },
      outcome: waiting ? { state: 'pending', summary: '' } : body.outcome,
    })
  }
}

/** Storage that takes only the links of the `valid`-th answer to a create, and later ones. */
function expiring(valid: number): typeof fetch {
  let creates = 0
  return async (input, init) => {
    const url = typeof input === 'string' ? input : ''
    if (url.includes('/files/')) {
      const generation = Number(new URL(url).searchParams.get('link'))
      if (generation < valid) return new Response('Request has expired', { status: 403 })
    }
    const answer = await fetch(input, init)
    if (!url.endsWith('/v1/builds')) return answer
    creates += 1
    const body = Object(await answer.json())
    const uploads = body.uploads.map((u: { url: string }) => ({
      ...u,
      url: `${u.url}?link=${creates}`,
    }))
    return Response.json({ ...body, uploads })
  }
}

const creations = (server: FakeCirci) =>
  server.to('/v1/builds').filter((r) => r.path === '/v1/builds')

describe('upload', () => {
  it('sends the CI actor as the author, and --author replaces it', async () => {
    await run({ env: { ...env, GITLAB_USER_LOGIN: 'ann', GITLAB_USER_ID: '12' } })
    expect(fake.json(fake.to('/v1/builds')[0]!)).toMatchObject({
      author: { login: 'ann', provider: 'gitlab', providerId: '12' },
    })
    await fake.stop()
    await run({ env: { ...env, GITLAB_USER_LOGIN: 'ann' }, author: ' zed ' })
    expect(fake.json(fake.to('/v1/builds')[0]!)).toMatchObject({ author: { login: 'zed' } })
  })

  it('sends the titles it knows, and none when it knows none', async () => {
    const mr = { CI_MERGE_REQUEST_IID: '3', CI_MERGE_REQUEST_TITLE: 'New home' }
    await run({ env: { ...env, ...mr } })
    expect(fake.json('POST', '/v1/builds')).toMatchObject({ prTitle: 'New home' })
    await run({ env: { ...env, CI_COMMIT_TITLE: 'Fix it' } })
    expect(fake.json('POST', '/v1/builds')).toMatchObject({ commitTitle: 'Fix it' })
    await run()
    expect(fake.json('POST', '/v1/builds')).not.toHaveProperty('prTitle')
    expect(fake.json('POST', '/v1/builds')).not.toHaveProperty('commitTitle')
  })

  it('sends the files the server asks for, finalizes, and says what happened', async () => {
    const result = await run()
    expect(result).toMatchObject({ exitCode: 0, uploaded: 1, deduplicated: 1 })
    expect(fake.to('/files/')).toHaveLength(1)

    const created = fake.json(fake.to('/v1/builds')[0]!)
    expect(created).toMatchObject({
      commitSha: 'f'.repeat(40),
      branch: 'feature',
      baseBranch: 'main',
      ancestryStatus: 'missing',
    })
    const finalized = fake.json(fake.to('/v1/builds/b1/finalize')[0]!)
    expect(finalized).toMatchObject({
      screenshots: [{ name: 'about' }, { name: 'home' }],
    })
    expect(lines.join('\n')).toContain('Build #7')
    expect(lines.join('\n')).toContain('1 uploaded, 1 already on the server')
  })

  it('resends files the server reports missing, then finalizes again', async () => {
    await run({}, { missingOnFirstFinalize: true })
    expect(fake.to('/files/')).toHaveLength(2)
    expect(fake.to('/v1/builds/b1/finalize')).toHaveLength(2)
  })

  it("says when a pull request comes from a fork, and nothing when it doesn't or can't tell", async () => {
    const pr = { ...env, CI_MERGE_REQUEST_IID: '3', CI_MERGE_REQUEST_PROJECT_ID: '1' }
    await run({ env: { ...pr, CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '2' } })
    expect(fake.json('POST', '/v1/builds')).toMatchObject({ prNumber: 3, fromFork: true })
    await run({ env: { ...pr, CI_MERGE_REQUEST_SOURCE_PROJECT_ID: '1' } })
    expect(fake.json('POST', '/v1/builds')).not.toHaveProperty('fromFork')
    await run({ env: pr })
    expect(fake.json('POST', '/v1/builds')).not.toHaveProperty('fromFork')
  })

  describe('when storage refuses links that expired', () => {
    it('asks the same build for new ones and goes on', async () => {
      const result = await run({ fetchImpl: expiring(2) })
      expect(result.exitCode).toBe(0)
      expect(fake.uploads()).toHaveLength(1)
      const [first, second] = creations(fake)
      expect(creations(fake)).toHaveLength(2)
      expect(second?.headers['idempotency-key']).toBe(first?.headers['idempotency-key'])
      expect(second?.body).toEqual(first?.body)
    })

    it('gives up when the new ones are refused too: no permission is no expiry', async () => {
      await expect(run({ fetchImpl: expiring(Infinity) })).rejects.toThrow(
        /403 Request has expired/,
      )
      expect(creations(fake)).toHaveLength(2)
    })
  })

  it("sends a shard with the run's nonce", async () => {
    await run({ shard: { index: 1, total: 3 } })
    expect(fake.json(fake.to('/v1/builds')[0]!)).toMatchObject({
      parallel: { nonce: 'run-1', total: 3 },
    })
    expect(fake.json(fake.to('/v1/builds/b1/finalize')[0]!)).toMatchObject({ shardIndex: '1' })
    expect(lines.join('\n')).toContain('shard 2 of 3 uploaded')
  })

  it("says what to do when a retried shard's screenshots differ from those of the finished build", async () => {
    const shard = { index: 1, total: 3 }
    const closed = "Build #7 is already complete; it can't take more screenshots"
    await expect(run({ shard, fetchImpl: refusingFinalize(closed) })).rejects.toThrow(
      /Build #7 already has every shard's screenshots.*start a new pipeline/,
    )
    // Another conflict keeps the server's words.
    const other = 'Another shard already uploaded this name'
    await expect(run({ shard, fetchImpl: refusingFinalize(other) })).rejects.toThrow(other)
  })

  it('refuses a malformed shard before sending anything', async () => {
    await expect(run({ shard: { index: 3, total: 3 } })).rejects.toThrow(UsageError)
    expect(fake.to('/v1/builds')).toHaveLength(0)
  })

  it('checks the shard flags before reading the folder or calling the server', async () => {
    // The folder doesn't exist: reading it first would say so instead of naming the shard flag.
    await expect(run({ dir: join(cwd, 'nowhere'), shard: { index: 0, total: 0 } })).rejects.toThrow(
      /--shard must look like 1\/4/,
    )
    expect(fake.requests).toHaveLength(0)
    await expect(
      run({
        dir: join(cwd, 'nowhere'),
        shard: { index: 0, total: 2 },
        env: { ...env, CIRCI_PARALLEL_NONCE: undefined },
      }),
    ).rejects.toThrow(/CIRCI_PARALLEL_NONCE/)
    expect(fake.requests).toHaveLength(0)
  })

  it('names a folder that does not exist', async () => {
    await expect(run({ dir: join(cwd, 'screenshotz') })).rejects.toThrow(
      /No such directory: .*screenshotz/,
    )
  })

  it('says how many screenshots it found and how many it sent', async () => {
    await run()
    const out = lines.join('\n')
    expect(out).toContain(`Found 2 screenshots in ${dir}`)
    expect(out).toContain('2 screenshots: 1 uploaded, 1 already on the server')
  })

  it('retries the calls that are safe to repeat, and the first answer is used', async () => {
    await run(
      { retryDelayMs: 1 },
      {
        failFirst: [
          { match: 'GET /v1/project', status: 502, times: 2 },
          { match: 'POST /v1/builds/b1/finalize', status: 500, times: 1 },
        ],
      },
    )
    expect(fake.to('/v1/project')).toHaveLength(3)
    expect(fake.to('/v1/builds/b1/finalize')).toHaveLength(2)
    // A plain build is created once: resending it could leave an orphan build.
    expect(
      fake.to('/v1/builds').filter((r) => r.method === 'POST' && r.path === '/v1/builds'),
    ).toHaveLength(1)
  })

  it('resends the creation of a plain build after a server error, with the same idempotency key', async () => {
    await run(
      { retryDelayMs: 1 },
      { failFirst: [{ match: 'POST /v1/builds', status: 500, times: 1 }] },
    )
    const sent = creations(fake)
    expect(sent).toHaveLength(2)
    expect(sent[0]?.headers['idempotency-key']).toBe(sent[1]?.headers['idempotency-key'])
  })

  it('resends the creation of a parallel build, which joins the same build', async () => {
    await run(
      { retryDelayMs: 1, shard: { index: 0, total: 2 } },
      { failFirst: [{ match: 'POST /v1/builds', status: 500, times: 1 }] },
    )
    expect(fake.to('/v1/builds').filter((r) => r.path === '/v1/builds')).toHaveLength(2)
  })

  it('needs a nonce to tell shards apart', async () => {
    await expect(
      run({ shard: { index: 0, total: 2 }, env: { ...env, CIRCI_PARALLEL_NONCE: undefined } }),
    ).rejects.toThrow(/CIRCI_PARALLEL_NONCE/)
  })

  it('refuses a folder with no screenshots', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'circi-cli-empty-'))
    try {
      await expect(run({ dir: empty })).rejects.toThrow(/No \.png files/)
    } finally {
      await rm(empty, { recursive: true, force: true })
    }
  })

  it('lets a shard with no screenshots report in, so the parallel build can complete', async () => {
    const empty = await mkdtemp(join(tmpdir(), 'circi-cli-empty-shard-'))
    try {
      const result = await run({ dir: empty, shard: { index: 2, total: 3 } })
      expect(result.uploaded).toBe(0)
      expect(fake.json(fake.to('/v1/builds')[0]!)).toMatchObject({
        parallel: { nonce: 'run-1', total: 3 },
        files: [],
      })
      expect(fake.json(fake.to('/v1/builds/b1/finalize')[0]!)).toMatchObject({
        shardIndex: '2',
        screenshots: [],
      })
      expect(lines.join('\n')).toContain('This shard has no screenshots')
    } finally {
      await rm(empty, { recursive: true, force: true })
    }
  })

  it('refuses to guess the commit outside a checkout', async () => {
    await expect(run({ env: {} })).rejects.toThrow(/Could not determine the commit/)
  })

  describe('waiting for the result', () => {
    it('exits 0 when it passes after polling', async () => {
      const result = await run({ wait: true }, { outcomes: ['pending', 'pass'] })
      expect(result.exitCode).toBe(0)
      expect(fake.to('/v1/builds/b1/status')).toHaveLength(2)
      expect(lines.join('\n')).toContain('All clear: 2 changed, 1 added, 0 removed, 3 unchanged')
    })

    it('exits 1 on changes when this job is the gate, and says where to review', async () => {
      const result = await run({ wait: true, gate: 'exit-code' }, { outcomes: ['fail'] })
      expect(result.exitCode).toBe(1)
      expect(fake.to('/v1/builds/b1/status')[0]?.path).toContain('gate=exit-code')
      expect(lines.join('\n')).toContain('Review the changes at')
      expect(lines.join('\n')).toContain('https://gitlab.test/job/1')
    })

    it('says to re-run every shard where a re-run starts a new build', async () => {
      const shard = { index: 0, total: 2 }
      const options = { wait: true, gate: 'exit-code', shard } as const
      const github = {
        GITHUB_ACTIONS: 'true',
        GITHUB_SHA: 'f'.repeat(40),
        GITHUB_RUN_ID: '9',
        GITHUB_RUN_ATTEMPT: '1',
      }
      await run({ ...options, env: github }, { outcomes: ['fail'] })
      expect(lines.join('\n')).toContain(
        'After approving, to unblock the merge, re-run every shard, not only the failed ones',
      )
      expect(lines.join('\n')).not.toContain('re-run this job')

      lines.length = 0
      await run({ ...options, env: github }, { buildStatus: 'error', outcomes: ['fail'] })
      expect(lines.join('\n')).toContain('To try again, re-run every shard')

      // A retried GitLab job keeps its pipeline, and so its build.
      lines.length = 0
      const gitlab = { ...env, CIRCI_PARALLEL_NONCE: undefined, CI_PIPELINE_ID: '3' }
      await run({ ...options, env: gitlab }, { outcomes: ['fail'] })
      expect(lines.join('\n')).toContain('After approving, re-run this job')
    })

    it("exits 0 on changes when the git host's check is the gate", async () => {
      const result = await run(
        { wait: true, gate: 'status' },
        { outcomes: ['fail'], gate: 'status' },
      )
      expect(result.exitCode).toBe(0)
    })

    it('exits 2 for a build the server could not process, with its reason and no review advice', async () => {
      const result = await run(
        { wait: true, gate: 'exit-code' },
        {
          buildStatus: 'error',
          errorMessage: 'The diff worker ran out of memory',
          outcomes: ['fail'],
        },
      )
      expect(result.exitCode).toBe(2)
      const out = lines.join('\n')
      expect(out).toContain('error: Build #7 failed to process: The diff worker ran out of memory')
      expect(out).toContain('Details: ')
      expect(out).not.toContain('Review the changes')
      expect(out).not.toContain('re-run this job')
    })

    it("exits 2 and names each screenshot that couldn't be read, with the reason, when the project blocks merges", async () => {
      const unreadable = [
        { name: 'home', reason: "Couldn't read this image: not a PNG (it's a JPEG file)" },
        { name: 'about', reason: "Couldn't read this image: the file is corrupt or truncated" },
      ]
      for (const gate of ['exit-code', 'status'] as const) {
        lines.length = 0
        // eslint-disable-next-line no-await-in-loop -- one run per gate
        const result = await run({ wait: true, gate }, { outcomes: ['fail'], gate, unreadable })
        expect(result.exitCode).toBe(2)
        const out = lines.join('\n')
        expect(out).toContain("2 couldn't be read")
        expect(out).toContain("error: home: Couldn't read this image: not a PNG (it's a JPEG file)")
        expect(out).toContain("error: about: Couldn't read this image: the file is corrupt")
        expect(out).toContain('Upload the build again with valid PNGs')
        expect(out).not.toContain('Review the changes')
      }
    })

    it("still names them but passes (exit 0) when the project doesn't block merges", async () => {
      const unreadable = [{ name: 'home', reason: "Couldn't read this image: the file is empty" }]
      const result = await run({ wait: true }, { outcomes: ['pass'], unreadable })
      expect(result.exitCode).toBe(0)
      expect(lines.join('\n')).toContain("error: home: Couldn't read this image: the file is empty")
    })

    it('says so when the server gives no reason for a failed build', async () => {
      await run({ wait: true }, { buildStatus: 'error', outcomes: ['fail'] })
      expect(lines.join('\n')).toContain('failed to process: the server gave no reason')
    })

    it('keeps the polling through a server that answers 502 for a while', async () => {
      const result = await run(
        { wait: true, retryDelayMs: 1 },
        {
          outcomes: ['pending', 'pass'],
          // More failures than one call retries: the wait itself has to carry on.
          failFirst: [{ match: 'GET /v1/builds/b1/status', status: 502, times: 6 }],
        },
      )
      expect(result.exitCode).toBe(0)
      expect(lines.join('\n')).toContain('still waiting')
    })

    describe('of a build whose other shards are still to come', () => {
      const shard = { index: 0, total: 2 }

      it('counts the timeout from when they are all in', async () => {
        const result = await run({
          wait: true,
          shard,
          pollIntervalMs: 10,
          waitTimeoutMs: 25,
          shardsTimeoutMs: 10_000,
          fetchImpl: secondShardAfter(8),
        })
        expect(result.exitCode).toBe(0)
        expect(lines.join('\n')).toContain('Waiting for the other shards (1 of 2 are in)')
      })

      it('gives up on one that never comes, and says that is why', async () => {
        const result = await run({
          wait: true,
          shard,
          pollIntervalMs: 5,
          waitTimeoutMs: 5,
          shardsTimeoutMs: 40,
          fetchImpl: secondShardAfter(Infinity),
        })
        expect(result.exitCode).toBe(2)
        expect(lines.join('\n')).toContain('timed out waiting for the other shards of build #7')
      })
    })

    it('exits 2 when the result never arrives in time', async () => {
      const result = await run(
        { wait: true, waitTimeoutMs: 20, pollIntervalMs: 10 },
        { outcomes: ['pending'] },
      )
      expect(result.exitCode).toBe(2)
      expect(lines.join('\n')).toContain('timed out')
    })
  })
})

describe('pollDelay (the --wait polling schedule)', () => {
  it('starts at 500 ms, grows gently and stops at 2 s', () => {
    const schedule = Array.from({ length: 8 }, (_, attempt) => pollDelay(attempt))
    expect(schedule).toEqual([500, 750, 1125, 1688, 2000, 2000, 2000, 2000])
    for (let i = 1; i < schedule.length; i += 1) {
      expect(schedule[i]).toBeGreaterThanOrEqual(schedule[i - 1] ?? 0)
    }
  })
})
