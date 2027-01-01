import type { Job } from '@circi/db'
import { claimJob, completeJob, GIT_NOTIFY_QUEUE, setCheckRunId } from '@circi/db/queue'
import * as schema from '@circi/db/schema'
import { createTestDb, seedBuild, seedGitLink, seedProject } from '@circi/db/testing'
import { refreshStaleChecks, reviewBuild } from '@circi/services'
import { recordingGithub } from '@circi/testing/hosts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { notifyGit } from '#jobs/notify-git.ts'

let t: createTestDb.Result
beforeAll(async () => {
  t = await createTestDb()
})
afterAll(async () => {
  await t.close()
})
beforeEach(async () => {
  await t.reset()
})

const HOUR = 3_600_000

async function nextJob(): Promise<Job> {
  const job = await claimJob(t.db, GIT_NOTIFY_QUEUE, 60)
  if (!job) throw new Error('no git-notify job')
  return job
}

/** A finished build of a linked project, with a notice job that failed for good. */
async function setup(options: { linkedAfter?: boolean } = {}) {
  const { project, owner } = await seedProject(t.db)
  if (!options.linkedAfter) {
    await seedGitLink(t.db, project.id, { externalId: '99', repoRef: 'acme/web' })
  }
  const build = await seedBuild(t.db, project.id, {
    status: 'complete',
    conclusion: 'changes_detected',
    changedSnapshots: ['home'],
    // The database's clock dates the connection, and Docker's may be off by a second.
    createdAt: new Date(Date.now() - (options.linkedAfter ? 60_000 : 0)),
  })
  if (options.linkedAfter) {
    await seedGitLink(t.db, project.id, { externalId: '99', repoRef: 'acme/web' })
  }
  return { project, owner, build }
}

const failPending = async (at: Date) =>
  t.db
    .update(schema.jobs)
    .set({ status: 'failed', finishedAt: at })
    .where(eq(schema.jobs.status, 'pending'))

describe('refreshStaleChecks', () => {
  it('reports a decision whose notice never reached the git host, then leaves the build alone', async () => {
    const { build, owner } = await setup()
    await setCheckRunId(t.db, build.id, '9001', 'complete:changes_detected:pending')
    await reviewBuild(t.db, { buildId: build.id, userId: owner.id, state: 'approved' })
    // Its job is still to run: nothing to do yet.
    expect(await refreshStaleChecks(t.db)).toBe(0)
    await failPending(new Date())
    expect(await refreshStaleChecks(t.db)).toBe(1)

    const fake = recordingGithub()
    const job = await nextJob()
    await notifyGit({ db: t.db, github: fake.github, publicOrigin: 'https://ci' }, job)
    await completeJob(t.db, job)
    expect(fake.checks[0]?.input).toMatchObject({
      existingId: '9001',
      report: { conclusion: 'success' },
    })
    expect(await refreshStaleChecks(t.db, { now: new Date(Date.now() + 5 * HOUR) })).toBe(0)
  })

  it('reports a build that has no check at all, unless the repository was connected later', async () => {
    await setup()
    expect(await refreshStaleChecks(t.db)).toBe(1)
    await t.reset()
    await setup({ linkedAfter: true })
    expect(await refreshStaleChecks(t.db)).toBe(0)
  })

  it('leaves checks alone whose reported state an older release did not record', async () => {
    const { build } = await setup()
    await setCheckRunId(t.db, build.id, '9001')
    expect(await refreshStaleChecks(t.db)).toBe(0)
  })

  it('waits longer each time for a build the host keeps refusing', async () => {
    await setup()
    const start = Date.now()
    const at = (minutes: number) => new Date(start + minutes * 60_000)
    expect(await refreshStaleChecks(t.db, { now: at(0) })).toBe(1)
    await failPending(at(0))
    expect(await refreshStaleChecks(t.db, { now: at(10) })).toBe(0)
    expect(await refreshStaleChecks(t.db, { now: at(16) })).toBe(1)
    await failPending(at(16))
    expect(await refreshStaleChecks(t.db, { now: at(40) })).toBe(0)
    expect(await refreshStaleChecks(t.db, { now: at(47) })).toBe(1)
  })

  it('does nothing while the connection needs attention', async () => {
    await setup()
    await t.db.update(schema.integrations).set({ needsAttention: true })
    expect(await refreshStaleChecks(t.db)).toBe(0)
  })
})
