import { getBuild } from '@circi/db/queries'
import { enqueueJob } from '@circi/db/queue'
import * as schema from '@circi/db/schema'
import { createTestDb, seedBuild, seedGitLink, seedProject } from '@circi/db/testing'
import { providerRegistry } from '@circi/integrations/git'
import { GithubApiError } from '@circi/integrations/github'
import { FsStorage } from '@circi/storage'
import { useTempDir } from '@circi/testing'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { giveUpExpiredJobs, runJob } from '#src/run-job.ts'
import type { startWorker } from '#src/runner.ts'

let t: createTestDb.Result
const tempDir = useTempDir('circi-runjob')
let deps: startWorker.Deps
const logged: { level: string; message: string }[] = []
const log = (level: string) => (_fields: unknown, message?: string) =>
  void logged.push({ level, message: message ?? '' })

beforeAll(async () => {
  t = await createTestDb()
  deps = {
    db: t.db,
    storage: new FsStorage({ path: tempDir.path }),
    logger: { info: log('info'), warn: log('warn'), error: log('error') },
  }
})
afterAll(async () => {
  await t.close()
})

const rowOf = async (id: number) =>
  (await t.db.select().from(schema.jobs).where(eq(schema.jobs.id, id)))[0]

describe('a job whose queue has no handler', () => {
  it('is failed with a clear error instead of running as a build or staying running', async () => {
    const [job] = await t.db
      .insert(schema.jobs)
      .values({
        queue: 'from-the-future',
        payload: {},
        status: 'running',
        attempts: 1,
        maxAttempts: 1,
      })
      .returning()
    if (!job) throw new Error('no job')
    await runJob(deps, job)
    expect(await rowOf(job.id)).toMatchObject({
      status: 'failed',
      lastError: 'no handler for queue "from-the-future"',
    })
    expect(logged.some((l) => l.level === 'error' && l.message.includes('no handler'))).toBe(true)
  })
})

describe('giveUpExpiredJobs', () => {
  it('fails a build job whose worker keeps dying, and fails the build as its give-up', async () => {
    const { project } = await seedProject(t.db)
    const build = await seedBuild(t.db, project.id, { status: 'processing' })
    await enqueueJob(t.db, {
      queue: 'process-build',
      payload: { buildId: build.id },
      maxAttempts: 1,
    })
    const [job] = await t.db
      .update(schema.jobs)
      .set({ status: 'running', attempts: 1, lockedUntil: new Date(0) })
      .where(eq(schema.jobs.queue, 'process-build'))
      .returning()
    if (!job) throw new Error('no job')
    expect(await giveUpExpiredJobs(deps)).toBe(1)
    expect(await rowOf(job.id)).toMatchObject({
      status: 'failed',
      lastError: 'lease expired too many times',
    })
    expect(await getBuild(t.db, build.id)).toMatchObject({
      status: 'error',
      errorMessage: 'lease expired too many times',
    })
    expect(await giveUpExpiredJobs(deps)).toBe(0)
  })
})

/** A `git-notify` job on its fifth and last usual attempt, against a git host that throws `error`. */
async function lastAttempt(error: Error) {
  const { project } = await seedProject(t.db)
  await seedGitLink(t.db, project.id, { externalId: '1', repoRef: 'acme/web' })
  const build = await seedBuild(t.db, project.id, { status: 'processing' })
  const [job] = await t.db
    .insert(schema.jobs)
    .values({
      queue: 'git-notify',
      payload: { buildId: build.id },
      status: 'running',
      attempts: 5,
      maxAttempts: 5,
    })
    .returning()
  if (!job) throw new Error('no job')
  const fail = async (): Promise<string> => {
    throw error
  }
  const providers = providerRegistry({ github: { upsertCheckRun: fail, upsertComment: fail } })
  await runJob({ ...deps, providers }, job)
  return rowOf(job.id)
}

describe('a job whose last usual attempt fails', () => {
  it('is retried while the git host is down, and no sooner than the host asked', async () => {
    expect(await lastAttempt(new GithubApiError(502, 'Bad gateway'))).toMatchObject({
      status: 'pending',
      maxAttempts: 6,
    })
    const limited = await lastAttempt(new GithubApiError(403, 'rate limit', { retryAfter: 1800 }))
    expect(limited?.status).toBe('pending')
    expect((limited?.runAt.getTime() ?? 0) - Date.now()).toBeGreaterThan(1_790_000)
  })

  it('is failed when the git host refuses it', async () => {
    expect(await lastAttempt(new GithubApiError(422, 'No commit found'))).toMatchObject({
      status: 'failed',
    })
  })
})

describe('a give-up step that fails', () => {
  it('is logged', async () => {
    const [job] = await t.db
      .insert(schema.jobs)
      .values({
        queue: 'process-build',
        payload: { buildId: 'not-a-uuid' },
        status: 'running',
        attempts: 1,
        maxAttempts: 1,
      })
      .returning()
    if (!job) throw new Error('no job')
    await runJob(deps, job)
    expect(logged).toContainEqual({ level: 'error', message: 'the give-up of a job failed' })
  })
})
