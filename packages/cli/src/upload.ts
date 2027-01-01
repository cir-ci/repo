import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'

import { ApiClient, ApiError, isRetryable } from './api.ts'
import { ciRunId, type detectCi, mergeResultSha, rerunGetsNewId } from './ci-env.ts'
import { mapLimit } from './concurrency.ts'
import { buildContext } from './context.ts'
import { errorLine, UsageError } from './errors.ts'
import { collectScreenshots } from './files.ts'
import { collectAncestry, gitRunner } from './git.ts'

export namespace upload {
  export interface Options {
    dir: string
    apiUrl: string
    token: string
    /** Build name, for several kinds of builds per commit (e.g. `chromium`, `mobile`). */
    name?: string
    wait?: boolean
    /**
     * This job uploads one shard of a parallel build: `index` is 0-based. Shards of one build
     * share a nonce (default: the CI run's id), and the build is processed once all `total` arrive.
     */
    shard?: { index: number; total: number; nonce?: string }
    /** Who blocks the merge: the git host's check (`status`) or this job (`exit-code`). Default: the server decides. */
    gate?: 'status' | 'exit-code'
    /** Who made the change (`--author`); replaces what the CI environment says. */
    author?: string
    /** How long `wait` waits for the result, once every shard is in. Default 10 minutes. */
    waitTimeoutMs?: number
    /** How long `wait` waits for the other shards first. Default 30 minutes, or `waitTimeoutMs` if longer. */
    shardsTimeoutMs?: number
    pollIntervalMs?: number
    /** First backoff between retries of a failed API call, in milliseconds (default 500). */
    retryDelayMs?: number
    /** Allow `git fetch` to complete shallow history (default true). */
    fetch?: boolean
    cwd?: string
    env?: Record<string, string | undefined>
    fetchImpl?: typeof fetch
    log?: (line: string) => void
  }

  export interface Result {
    /**
     * 0 pass, 1 the result should block the merge, 2 something went wrong (including a build the
     * server couldn't process).
     */
    exitCode: 0 | 1 | 2
    build: ApiClient.Build
    ci: detectCi.Context
    ancestry: collectAncestry.Result
    uploaded: number
    deduplicated: number
    status?: ApiClient.Status
  }
}

const UPLOAD_CONCURRENCY = 8
const SHARDS_TIMEOUT_MS = 30 * 60_000

/** On a CI where a shard that runs again starts a new build, which needs all of them. */
const ALL_SHARDS =
  're-run every shard, not only the failed ones (a shard on its own starts a build that waits for the others)'

export async function upload(options: upload.Options): Promise<upload.Result> {
  const log = options.log ?? ((line: string) => console.log(line))
  const env = options.env ?? process.env
  const cwd = options.cwd ?? process.cwd()

  // Check the flags before touching the disk or the network.
  const parallel = parallelOf(options.shard, env)

  const client = new ApiClient({
    baseUrl: options.apiUrl,
    token: options.token,
    fetch: options.fetchImpl,
    retryDelayMs: options.retryDelayMs,
  })
  const git = gitRunner(cwd)

  // Hashing the files, asking the server about the project and reading the checkout don't
  // depend on each other.
  const [shots, context] = await Promise.all([
    collectScreenshots(options.dir),
    (async () => {
      const [project, ci] = await Promise.all([client.project(), buildContext(env, git)])
      if (options.author?.trim()) ci.author = { login: options.author.trim() }
      const isBaseBranchBuild = !ci.prNumber && ci.branch === project.defaultBranch
      const ancestry = await collectAncestry(git, {
        headSha: ci.commitSha,
        mergeResultSha: mergeResultSha(env),
        baseBranch: ci.baseBranch ?? project.defaultBranch,
        isBaseBranchBuild,
        fetch: options.fetch ?? true,
      })
      return { project, ci, commitSha: ci.commitSha, isBaseBranchBuild, ancestry }
    })(),
  ])
  // A shard with nothing to show (more shards than tests, or every test skipped) still reports in:
  // the build is processed once all its shards have arrived, so a missing one would stall it.
  if (shots.length === 0 && !options.shard) {
    throw new UsageError(`No .png files found in ${options.dir}`)
  }
  const { project, ci, commitSha, isBaseBranchBuild, ancestry } = context
  log(`Found ${plural(shots.length, 'screenshot')} in ${options.dir}`)
  if (shots.length === 0)
    log('This shard has no screenshots; reporting it so the build can complete')
  if (ancestry.warning) {
    log(
      `warning: ${ancestry.warning}. CirCI will compare against the latest ${project.defaultBranch} build instead.`,
    )
  }

  log(
    `Uploading for ${commitSha.slice(0, 12)}` +
      (ci.branch ? ` on ${ci.branch}` : '') +
      (ci.prNumber ? ` (PR #${ci.prNumber})` : ''),
  )
  const createBody = {
    commitSha,
    ...(options.name ? { name: options.name } : {}),
    branch: ci.branch ?? null,
    prNumber: ci.prNumber ?? null,
    // What the build is called in the dashboard; a server that predates titles ignores them.
    ...(ci.prNumber && ci.prTitle ? { prTitle: ci.prTitle } : {}),
    ...(ci.commitTitle ? { commitTitle: ci.commitTitle } : {}),
    // Its `main` isn't the project's. Left out when unknown; a server that predates it ignores it.
    ...(ci.fromFork ? { fromFork: true } : {}),
    baseBranch: ci.baseBranch ?? (isBaseBranchBuild ? null : project.defaultBranch),
    mergeBaseSha: ancestry.mergeBaseSha ?? null,
    ancestorShas: ancestry.ancestorShas,
    ancestryStatus: ancestry.status,
    ...(parallel ? { parallel } : {}),
    ...(ci.author ? { author: ci.author } : {}),
    files: uniqueFiles(shots),
  }
  const createKey = randomUUID()
  const { build, uploads } = await client.createBuild(createBody, createKey)
  const links = new UploadLinks(
    uploads,
    async () => (await client.createBuild(createBody, createKey)).uploads,
  )

  const byHash = new Map(shots.map((s) => [s.sha256, s]))
  const unique = byHash.size
  const deduplicated = unique - uploads.length
  log(
    `Build #${build.number}: sending ${uploads.length} of ${unique} files (${deduplicated} already on the server)`,
  )
  await sendAll(
    client,
    uploads.map((u) => u.sha256),
    { links, byHash, log },
  )
  const finalizeBody = {
    ...(options.shard ? { shardIndex: String(options.shard.index) } : {}),
    screenshots: shots.map((s) => ({
      name: s.name,
      sha256: s.sha256,
      ...(s.metadata ? { metadata: s.metadata } : {}),
    })),
  }
  let finalized: Awaited<ReturnType<ApiClient['finalize']>>
  try {
    finalized = await client.finalize(build.id, finalizeBody)
  } catch (err) {
    // Something didn't land (e.g. a storage hiccup): resend those files once, then retry.
    const missing = missingFrom(err)
    if (!missing) {
      // A retried shard joins the build it was part of. Once all shards are in, that build only takes
      // the same screenshots again: with one that differs, retrying can't ever work.
      if (options.shard && err instanceof ApiError && err.status === 409 && isClosed(err)) {
        throw new UsageError(
          `Build #${build.number} already has every shard's screenshots, and this shard's differ from the ones it sent before. A retried shard can't replace them: start a new pipeline, with every shard.`,
        )
      }
      throw err
    }
    log(`${plural(missing.length, 'file')} didn't arrive; sending again`)
    const known = uploads.map((u) => u.sha256).filter((sha256) => missing.includes(sha256))
    await sendAll(client, known, { links, byHash, log })
    finalized = await client.finalize(build.id, finalizeBody)
  }
  log(`Build #${build.number}: ${build.url}`)
  if (options.shard) {
    log(`  shard ${options.shard.index + 1} of ${options.shard.total} uploaded`)
  }
  log(
    `  ${plural(shots.length, 'screenshot')}: ${uploads.length} uploaded, ${deduplicated} already on the server`,
  )

  const result: upload.Result = {
    exitCode: 0,
    build,
    ci,
    ancestry,
    uploaded: uploads.length,
    deduplicated,
  }
  if (!options.wait) return result

  const { complete, shardsReceived, shardsTotal } = finalized
  log(
    complete
      ? 'Waiting for the result…'
      : `Waiting for the other shards (${shardsReceived} of ${shardsTotal} are in), then for the result…`,
  )
  const timeoutMs = options.waitTimeoutMs ?? 10 * 60_000
  const { status, shardsMissing } = await waitForResult(client, build.id, {
    timeoutMs,
    // The other shards may still be queued or testing: that is no delay of the server's.
    shardsTimeoutMs: complete
      ? 0
      : (options.shardsTimeoutMs ?? Math.max(SHARDS_TIMEOUT_MS, timeoutMs)),
    ...(options.pollIntervalMs !== undefined ? { intervalMs: options.pollIntervalMs } : {}),
    ...(options.gate ? { gate: options.gate } : {}),
    onTransient: (err) => log(`warning: ${errorLine(err)}; still waiting`),
  })
  result.status = status
  const allShards = options.shard && !options.shard.nonce && rerunGetsNewId(env)
  if (!status) {
    log(
      shardsMissing
        ? `error: timed out waiting for the other shards of build #${build.number}: their jobs failed, or are still running. ${allShards ? `To try again, ${ALL_SHARDS}` : 'Check them, then re-run this job'}`
        : 'error: timed out waiting for the build to be processed',
    )
    result.exitCode = 2
    return result
  }
  if (status.build.status === 'error') {
    // The server couldn't process the build: nothing to review, so no review advice either.
    // (A project that doesn't block merges still gets a pass from the server, with its warning.)
    log(
      `error: Build #${status.build.number} failed to process: ${status.errorMessage ?? 'the server gave no reason'}`,
    )
    if (status.outcome.warning) log(`warning: ${status.outcome.warning}`)
    log(`Details: ${status.build.url}`)
    if (allShards) log(`To try again, ${ALL_SHARDS}`)
    if (status.outcome.state === 'fail') result.exitCode = 2
    return result
  }
  const c = status.counts
  log(
    `${status.outcome.summary}: ${c.changed} changed, ${c.added} added, ${c.removed} removed, ${c.unchanged} unchanged${c.failed ? `, ${c.failed} couldn't be read` : ''}`,
  )
  if (status.outcome.warning) log(`warning: ${status.outcome.warning}`)
  if (c.failed > 0) {
    // An input problem, not a visual change: no review settles it. It follows the project's
    // blocking setting like a build that failed to process: when the outcome fails the job ends
    // with an error (2) rather than the "needs review" exit (1); otherwise it passes, warned.
    for (const shot of status.unreadable) log(`error: ${shot.name}: ${shot.reason}`)
    log(`Upload the build again with valid PNGs: ${status.build.url}`)
    if (status.outcome.state === 'fail') result.exitCode = 2
    return result
  }
  if (status.outcome.state === 'fail') {
    // With an integration the commit status is the gate and the job doesn't fail on changes (PLAN §7.4).
    if (status.gate === 'exit-code') {
      log(`Review the changes at ${status.build.url}`)
      if (allShards) {
        log(
          `After approving, to unblock the merge, ${ALL_SHARDS}${ci.jobUrl ? `: ${ci.jobUrl}` : ''}`,
        )
      } else if (ci.jobUrl) {
        log(`After approving, re-run this job to unblock the merge: ${ci.jobUrl}`)
      }
      result.exitCode = 1
    }
  }
  return result
}

/** Checks `--shard`/`--nonce` and returns what the server needs, or undefined for a whole build. */
function parallelOf(
  shard: upload.Options['shard'],
  env: Record<string, string | undefined>,
): { nonce: string; total: number } | undefined {
  if (!shard) return undefined
  const { index, total } = shard
  if (
    !Number.isInteger(index) ||
    !Number.isInteger(total) ||
    total < 1 ||
    index < 0 ||
    index >= total
  ) {
    throw new UsageError(
      "--shard must look like 1/4: this job's number, then how many jobs there are",
    )
  }
  const nonce = shard.nonce ?? ciRunId(env)
  if (!nonce) {
    throw new UsageError(
      'Could not tell which CI run these shards belong to. Set CIRCI_PARALLEL_NONCE (or --nonce) to the same value in every shard.',
    )
  }
  return { nonce, total }
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

/** A build's status while it waits for shards. */
const UPLOADING = new Set(['pending', 'uploading'])

/**
 * Polls until the build has a result. The time for that (`timeoutMs`) counts from when the build has
 * all its shards; until then `shardsTimeoutMs` does. No `status` when time ran out, and
 * `shardsMissing` when it ran out before the last shard came.
 */
async function waitForResult(
  client: ApiClient,
  buildId: string,
  opts: {
    timeoutMs: number
    /** 0 when every shard is in already. */
    shardsTimeoutMs: number
    intervalMs?: number
    gate?: 'status' | 'exit-code'
    onTransient: (err: unknown) => void
  },
): Promise<{ status?: ApiClient.Status; shardsMissing: boolean }> {
  let shardsMissing = opts.shardsTimeoutMs > 0
  let deadline = Date.now() + (shardsMissing ? opts.shardsTimeoutMs : opts.timeoutMs)
  let warned = false
  for (let attempt = 0; ; attempt += 1) {
    let status: ApiClient.Status | undefined
    try {
      // oxlint-disable-next-line no-await-in-loop -- polling
      status = await client.status(buildId, opts.gate)
    } catch (err) {
      // The client already retried; a server that is still down keeps us waiting until the deadline.
      if (!isRetryable(err, true)) throw err
      if (!warned) opts.onTransient(err)
      warned = true
    }
    if (status && status.outcome.state !== 'pending') return { status, shardsMissing: false }
    if (status && shardsMissing && !UPLOADING.has(status.build.status)) {
      shardsMissing = false
      deadline = Date.now() + opts.timeoutMs
    }
    const delay = opts.intervalMs ?? pollDelay(attempt)
    if (Date.now() + delay > deadline) return { shardsMissing }
    // oxlint-disable-next-line no-await-in-loop -- polling interval
    await sleep(delay)
  }
}

/**
 * How long to wait before the next status poll: 500 ms at first, so a build that finishes in a
 * moment is seen at once, growing by half each time to a ceiling of 2 s, so a long build is not
 * hammered. `attempt` counts from 0.
 */
export function pollDelay(attempt: number): number {
  return Math.min(2_000, Math.round(500 * 1.5 ** attempt))
}

function uniqueFiles(shots: collectScreenshots.Screenshot[]) {
  const seen = new Map<string, { sha256: string; size: number; contentType: string }>()
  for (const s of shots)
    seen.set(s.sha256, { sha256: s.sha256, size: s.size, contentType: 'image/png' })
  return [...seen.values()]
}

/**
 * Where to send each file. Links straight to storage are signed for some minutes, all of them when
 * the build is made, so a long upload outlives them: storage then answers 403 and they are renewed.
 */
class UploadLinks {
  private current: Map<string, ApiClient.UploadInstruction>
  private renewal: Promise<void> | undefined
  private readonly request: () => Promise<ApiClient.UploadInstruction[]>

  constructor(
    first: ApiClient.UploadInstruction[],
    request: () => Promise<ApiClient.UploadInstruction[]>,
  ) {
    this.current = new Map(first.map((u) => [u.sha256, u]))
    this.request = request
  }

  get(sha256: string): ApiClient.UploadInstruction | undefined {
    return this.current.get(sha256)
  }

  /** A link newer than `stale`: files refused together share one request for new ones. */
  async newerThan(stale: ApiClient.UploadInstruction): Promise<ApiClient.UploadInstruction> {
    if (this.current.get(stale.sha256) === stale) {
      this.renewal ??= this.request()
        .then((fresh) => {
          this.current = new Map([...this.current, ...fresh.map((u) => [u.sha256, u] as const)])
        })
        .finally(() => {
          this.renewal = undefined
        })
      await this.renewal
    }
    return this.current.get(stale.sha256) ?? stale
  }
}

/** Storage refused the link itself: it expired, or it never was allowed. */
function isRefusedLink(instruction: ApiClient.UploadInstruction, err: unknown): boolean {
  const cause = err instanceof Error ? err.cause : undefined
  return instruction.auth === 'none' && cause instanceof ApiError && cause.status === 403
}

async function sendAll(
  client: ApiClient,
  files: string[],
  {
    links,
    byHash,
    log,
  }: {
    links: UploadLinks
    byHash: Map<string, collectScreenshots.Screenshot>
    log: (line: string) => void
  },
): Promise<void> {
  let done = 0
  // A line per quarter, so a long upload shows life in a CI log without a line per file.
  const step = Math.max(1, Math.ceil(files.length / 4))
  await mapLimit(files, UPLOAD_CONCURRENCY, async (sha256) => {
    const shot = byHash.get(sha256)
    const link = links.get(sha256)
    if (!shot || !link) throw new Error(`Server asked for unknown file ${sha256}`)
    const bytes = await readFile(shot.path)
    try {
      await client.upload(link, bytes)
    } catch (err) {
      if (!isRefusedLink(link, err)) throw err
      const renewed = await links.newerThan(link)
      // The same link again would be refused again.
      if (renewed.url === link.url) throw err
      await client.upload(renewed, bytes)
    }
    done += 1
    if (files.length > 4 && (done % step === 0 || done === files.length)) {
      log(`  uploaded ${done} of ${files.length}`)
    }
  })
}

/** The server's answer for a build that stopped taking screenshots (`finalizeShard` in @circi/db). */
function isClosed(err: ApiError): boolean {
  return err.message.includes("can't take more screenshots")
}

function missingFrom(err: unknown): string[] | undefined {
  if (!(err instanceof ApiError) || err.status !== 409) return undefined
  const body = err.body
  if (
    typeof body !== 'object' ||
    body === null ||
    !('missing' in body) ||
    !Array.isArray(body.missing)
  ) {
    return undefined
  }
  return body.missing.filter((m): m is string => typeof m === 'string')
}
