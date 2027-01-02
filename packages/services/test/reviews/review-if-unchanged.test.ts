import { decodeLiveNotice, type LiveNotice } from '@circi/core'
import type { Database } from '@circi/db'
import { getBuildDetail } from '@circi/db/queries'
import { GIT_NOTIFY_QUEUE } from '@circi/db/queue'
import { listBuildDiffs, replaceBuildDiffs, setBuildResult } from '@circi/db/repositories'
import * as schema from '@circi/db/schema'
import {
  addTestMember,
  createTestDb,
  seedBuild,
  seedGitLink,
  seedProject,
  seedUser,
} from '@circi/db/testing'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  LIVE_CHANNEL,
  requestReviewsUndoable,
  requeueBuild,
  reviewBuildUndoable,
  reviewSnapshotsUndoable,
  undoAction,
} from '#src/index.ts'

/**
 * A decision on what the person saw, while somebody else decides or the build is compared again. The
 * other change is made first and held open, so the decision starts before it is committed.
 */

let t: createTestDb.Result
const live: LiveNotice[] = []
beforeAll(async () => {
  t = await createTestDb()
  await t.listen(LIVE_CHANNEL, (payload) => {
    const notice = decodeLiveNotice(payload)
    if (notice) live.push(notice)
  })
})
afterAll(async () => {
  await t.close()
})

/** A build with changes to `a`, `b` and `c`, or without any, in a project where a person decides. */
async function setup(changedSnapshots = ['a', 'b', 'c']) {
  const { project, workspace, owner } = await seedProject(t.db)
  const [ann, bob] = [await seedUser(t.db), await seedUser(t.db)]
  for (const { id: userId } of [ann, bob]) {
    // oxlint-disable-next-line no-await-in-loop -- two of them
    await addTestMember(t.db, { workspaceId: workspace.id, userId })
  }
  await t.db
    .update(schema.projects)
    .set({ autoApproveNoChanges: false })
    .where(eq(schema.projects.id, project.id))
  const conclusion = changedSnapshots.length > 0 ? 'changes_detected' : 'no_changes'
  const build = await seedBuild(t.db, project.id, {
    branch: 'feature',
    author: { login: 'owner', userId: owner.id },
    status: 'complete',
    conclusion,
    changedSnapshots,
  })
  await t.db
    .update(schema.builds)
    .set({ conclusion, completedAt: new Date() })
    .where(eq(schema.builds.id, build.id))
  await seedGitLink(t.db, project.id, { externalId: '1', repoRef: 'acme/web' })
  await t.db.delete(schema.jobs)

  const detail = async () => {
    const found = await getBuildDetail(t.db, project.id, build.number)
    if (!found) throw new Error('no build')
    return found
  }
  const common = { projectId: project.id, buildId: build.id }
  return {
    project,
    owner,
    ann,
    bob,
    build,
    detail,
    /** What the page shows now. */
    seen: async () =>
      (await detail()).diffs.map((d) => ({
        name: d.name,
        comparison: d.id,
        decision: d.review?.id ?? null,
      })),
    seenBuild: async () => {
      const { build: now, reviews } = await detail()
      const decision = reviews.find((r) => r.state === now.reviewStatus)?.id ?? null
      return { completedAt: now.completedAt?.toISOString() ?? null, decision }
    },
    decisions: async () =>
      Object.fromEntries(
        (await detail()).diffs.map((d) => [
          d.name,
          d.review && `${d.review.decision} by ${d.review.reviewer?.id}`,
        ]),
      ),
    decide: (
      who: { id: string },
      decision: 'approved' | 'rejected',
      snapshotNames: string[] | 'undecided',
      seen?: { name: string; comparison: string; decision?: string | null }[],
      db: Database = t.db,
    ) =>
      reviewSnapshotsUndoable(db, {
        ...common,
        userId: who.id,
        decision,
        snapshotNames,
        ...(seen ? { seen } : {}),
      }),
    decideBuild: (
      who: { id: string },
      state: 'approved' | 'rejected',
      seenBuild?: { completedAt: string | null; decision?: string | null },
      db: Database = t.db,
    ) =>
      reviewBuildUndoable(db, {
        ...common,
        userId: who.id,
        state,
        ...(seenBuild ? { seenBuild } : {}),
      }),
    undo: (who: { id: string }, id: string | undefined, db: Database = t.db) =>
      undoAction(db, { id: id ?? '', userId: who.id, projectId: project.id }),
    /** Runs it again; every comparison is a new one, with the same result unless told otherwise. */
    compareAgain: async (tx: Database, as: 'the same' | 'changed' = 'the same') => {
      const before = await listBuildDiffs(tx, build.id)
      await requeueBuild(tx, build.id)
      const rows = before.map(({ id: _id, ...row }) => row)
      await replaceBuildDiffs(
        tx,
        build.id,
        as === 'changed'
          ? [{ buildId: build.id, name: 'new', status: 'added', jobStatus: 'done' }]
          : rows,
      )
      await setBuildResult(tx, build, {
        conclusion: as === 'changed' ? 'changes_detected' : conclusion,
        approval: 'none',
      })
    },
  }
}

const gate = () => {
  const { promise, resolve } = Promise.withResolvers<void>()
  return { open: resolve, opened: promise }
}

/** Runs `second` while `first` is done but not committed; the second has to wait for it. */
async function during<T>(
  first: (tx: Database) => Promise<unknown>,
  second: () => Promise<T>,
): Promise<T> {
  const [done, commit] = [gate(), gate()]
  const held = t.db.transaction(async (tx) => {
    await first(tx)
    done.open()
    await commit.opened
  })
  await Promise.race([done.opened, held])
  const result = second()
  result.catch(() => {})
  try {
    await expect
      .poll(() =>
        t.db.$count(
          sql`pg_stat_activity`,
          sql`datname = current_database() and wait_event_type = 'Lock'`,
        ),
      )
      .toBeGreaterThan(0)
  } finally {
    commit.open()
  }
  await held
  return result
}

const queued = async () => (await t.db.select().from(schema.jobs)).map((j) => j.queue)

describe('a decision on what was seen', () => {
  it('leaves out what somebody decided in the same moment, and saves the rest', async () => {
    const { ann, bob, seen, decide, decisions } = await setup()
    const saw = await seen()
    const { leftOut, build } = await during(
      (tx) => decide(bob, 'rejected', ['a'], undefined, tx),
      () => decide(ann, 'approved', ['a', 'b', 'c'], saw),
    )
    expect(leftOut).toEqual([
      { name: 'a', reason: 'decided_since', decision: { decision: 'rejected', by: bob.name } },
    ])
    expect(build.reviewStatus).toBe('rejected')
    expect(await decisions()).toEqual({
      a: `rejected by ${bob.id}`,
      b: `approved by ${ann.id}`,
      c: `approved by ${ann.id}`,
    })
  })

  it('leaves out a changed mind, and a decision that was taken back', async () => {
    const { ann, bob, seen, decide, undo, decisions } = await setup()
    const first = await decide(bob, 'approved', ['a'])
    await decide(bob, 'approved', ['b'])
    const saw = await seen()
    const { leftOut } = await during(
      async (tx) => {
        await undo(bob, first.undo?.id, tx)
        await decide(bob, 'rejected', ['b'], undefined, tx)
      },
      () => decide(ann, 'rejected', ['a', 'b', 'c'], saw),
    )
    expect(leftOut).toEqual([
      { name: 'a', reason: 'decided_since', decision: null },
      { name: 'b', reason: 'decided_since', decision: { decision: 'rejected', by: bob.name } },
    ])
    expect(await decisions()).toMatchObject({ a: null, c: `rejected by ${ann.id}` })
  })

  it('saves nothing when the build is compared again in the same moment', async () => {
    const { ann, seen, decide, decisions, compareAgain } = await setup()
    const saw = await seen()
    const { leftOut, undo, build } = await during(compareAgain, () =>
      decide(ann, 'approved', ['a', 'b', 'c'], saw),
    )
    expect(leftOut).toEqual(
      ['a', 'b', 'c'].map((name) => ({ name, reason: 'compared_again', decision: null })),
    )
    expect(undo).toBeNull()
    expect(build.reviewStatus).toBe('pending')
    expect(await decisions()).toEqual({ a: null, b: null, c: null })
  })

  it('keeps one of two opposite decisions sent at once, whichever comes first', async () => {
    const { ann, bob, seen, decide, decisions } = await setup()
    const saw = await seen()
    const [one, two] = await Promise.all([
      decide(ann, 'approved', ['a', 'b', 'c'], saw),
      decide(bob, 'rejected', ['a', 'b', 'c'], saw),
    ])
    const [won, lost] = one.leftOut.length === 0 ? [one, two] : [two, one]
    expect([won.leftOut.length, lost.leftOut.length]).toEqual([0, 3])
    expect([won.undo === null, lost.undo === null]).toEqual([false, true])
    const made = won === one ? `approved by ${ann.id}` : `rejected by ${bob.id}`
    expect(await decisions()).toEqual({ a: made, b: made, c: made })
  })

  it('overwrites as before without what was seen', async () => {
    const { ann, bob, decide, decisions } = await setup()
    const { leftOut } = await during(
      (tx) => decide(bob, 'rejected', ['a'], undefined, tx),
      () => decide(ann, 'approved', ['a']),
    )
    expect(leftOut).toEqual([])
    expect(await decisions()).toMatchObject({ a: `approved by ${ann.id}` })
    await expect(decide(ann, 'approved', ['gone'])).rejects.toMatchObject({ name: 'ConflictError' })
  })

  it('"undecided" covers what was seen undecided, and says what it left out', async () => {
    const { ann, bob, seen, decide, decisions } = await setup()
    await decide(bob, 'rejected', ['a'])
    const saw = (await seen()).filter((s) => s.name !== 'c')
    await decide(bob, 'rejected', ['b'])
    const { leftOut } = await decide(ann, 'approved', 'undecided', saw)
    expect(leftOut).toEqual([
      { name: 'c', reason: 'not_seen', decision: null },
      { name: 'b', reason: 'decided_since', decision: { decision: 'rejected', by: bob.name } },
    ])
    expect(await decisions()).toMatchObject({ a: `rejected by ${bob.id}`, c: null })
  })

  it('takes the same request twice, and a second thought before the first was answered', async () => {
    const { ann, seen, decide, decisions } = await setup()
    const saw = await seen()
    await decide(ann, 'approved', ['a'], saw)
    expect(await decide(ann, 'approved', ['a'], saw)).toMatchObject({ leftOut: [], undo: null })
    const unsaved = saw.map(({ name, comparison }) => ({ name, comparison }))
    expect((await decide(ann, 'rejected', ['a'], unsaved)).leftOut).toEqual([])
    expect(await decisions()).toMatchObject({ a: `rejected by ${ann.id}` })
  })

  it('is no decision on a build that has no changes any more', async () => {
    const { ann, build, seen, decide, detail } = await setup()
    const saw = await seen()
    await t.db
      .update(schema.builds)
      .set({ conclusion: 'no_changes' })
      .where(eq(schema.builds.id, build.id))
    const { leftOut } = await decide(ann, 'approved', ['a'], saw)
    expect(leftOut).toEqual([{ name: 'a', reason: 'compared_again', decision: null }])
    expect((await decide(ann, 'approved', 'undecided', [])).leftOut).toEqual([
      { name: null, reason: 'compared_again', decision: null },
    ])
    expect((await detail()).build.reviewStatus).toBe('pending')
  })
})

describe('what follows a decision', () => {
  it('is nothing when nothing was saved: no webhook, check, notice, live update or closed request', async () => {
    const { project, owner, ann, bob, build, seen, decide } = await setup()
    const saw = await seen()
    await decide(bob, 'approved', ['a', 'b', 'c'])
    // Asked again after that: the decision that isn't saved mustn't answer it.
    await requestReviewsUndoable(t.db, {
      projectId: project.id,
      buildIds: [build.id],
      reviewerIds: [ann.id],
      requestedById: owner.id,
    })
    const rows = async () => ({
      jobs: await queued(),
      notices: (await t.db.select().from(schema.notifications)).map((n) => [n.id, n.readAt]),
      requests: (await t.db.select().from(schema.reviewRequests)).map((r) => [r.id, r.state]),
      undo: (await t.db.select().from(schema.undoActions)).length,
    })
    const before = await rows()
    live.length = 0
    expect((await decide(ann, 'rejected', ['a', 'b', 'c'], saw)).leftOut).toHaveLength(3)
    expect(await rows()).toEqual(before)
    // Another build's decision is heard after anything this one would have sent.
    const other = await setup()
    await other.decide(other.ann, 'approved', ['a'])
    await expect.poll(() => JSON.stringify(live)).toContain(other.project.id)
    expect(JSON.stringify(live)).not.toContain(project.id)
  })

  it('tells what was saved: approving the rest of a build someone rejects stays a rejection', async () => {
    const { owner, ann, bob, seen, decide } = await setup()
    const saw = await seen()
    await decide(bob, 'rejected', ['a'])
    await t.db.delete(schema.jobs)
    const { leftOut } = await decide(ann, 'approved', ['a', 'b', 'c'], saw)
    expect(leftOut).toHaveLength(1)
    // The pull request's comment counts screenshots, so it follows; the build's status didn't move.
    expect(await queued()).toEqual([GIT_NOTIFY_QUEUE])
    const kinds = (
      await t.db
        .select()
        .from(schema.notifications)
        .where(eq(schema.notifications.userId, owner.id))
    ).map((n) => n.kind)
    expect(kinds).toEqual(['build_rejected'])
  })
})

describe('a build without changes', () => {
  it('is left as somebody decided it in the same moment', async () => {
    const { ann, bob, seenBuild, decideBuild, detail } = await setup([])
    const saw = await seenBuild()
    const { leftOut, undo } = await during(
      (tx) => decideBuild(bob, 'rejected', undefined, tx),
      () => decideBuild(ann, 'approved', saw),
    )
    expect(leftOut).toEqual([
      { name: null, reason: 'decided_since', decision: { decision: 'rejected', by: bob.name } },
    ])
    expect(undo).toBeNull()
    expect((await detail()).build.reviewStatus).toBe('rejected')
  })

  it.each(['the same', 'changed'] as const)(
    'is not approved when it is compared again in the same moment, and is %s',
    async (as) => {
      const { ann, seenBuild, decideBuild, compareAgain, detail } = await setup([])
      const saw = await seenBuild()
      const { leftOut } = await during(
        (tx) => compareAgain(tx, as),
        () => decideBuild(ann, 'approved', saw),
      )
      expect(leftOut).toEqual([{ name: null, reason: 'compared_again', decision: null }])
      expect((await detail()).build.reviewStatus).toBe('pending')
    },
  )

  it('is approved as it was seen, and refused for one with changes', async () => {
    const plain = await setup([])
    const { leftOut, build } = await plain.decideBuild(
      plain.ann,
      'approved',
      await plain.seenBuild(),
    )
    expect([leftOut, build.reviewStatus]).toEqual([[], 'approved'])
    const again = await plain.decideBuild(plain.bob, 'rejected', await plain.seenBuild())
    expect(again.leftOut).toEqual([])
    const other = await setup()
    await expect(
      other.decideBuild(other.ann, 'approved', await other.seenBuild()),
    ).rejects.toMatchObject({ name: 'ConflictError' })
  })
})

describe('undo', () => {
  it('takes back only what was saved, not what was left out', async () => {
    const { ann, bob, seen, decide, undo, decisions } = await setup()
    const saw = await seen()
    await decide(bob, 'rejected', ['a'])
    const mine = await decide(ann, 'approved', ['a', 'b'], saw)
    await undo(ann, mine.undo?.id)
    expect(await decisions()).toEqual({ a: `rejected by ${bob.id}`, b: null, c: null })
  })

  it('never takes back a newer decision made in the same moment', async () => {
    const { ann, bob, decide, undo, decisions } = await setup()
    const mine = await decide(ann, 'approved', ['a', 'b'])
    await expect(
      during(
        (tx) => decide(bob, 'rejected', ['a'], undefined, tx),
        () => undo(ann, mine.undo?.id),
      ),
    ).rejects.toMatchObject({ name: 'ConflictError' })
    expect(await decisions()).toMatchObject({
      a: `rejected by ${bob.id}`,
      b: `approved by ${ann.id}`,
    })
  })

  it('never takes back a newer decision on a build without changes', async () => {
    const { ann, bob, decideBuild, undo, detail } = await setup([])
    const mine = await decideBuild(ann, 'approved')
    await expect(
      during(
        async (tx) => {
          await decideBuild(bob, 'rejected', undefined, tx)
          await decideBuild(bob, 'approved', undefined, tx)
        },
        () => undo(ann, mine.undo?.id),
      ),
    ).rejects.toMatchObject({ name: 'ConflictError' })
    expect((await detail()).build.reviewStatus).toBe('approved')
  })

  it('reopens no review request of a build that somebody decided by another screenshot since', async () => {
    const { project, owner, ann, bob, build, decide, undo } = await setup()
    await requestReviewsUndoable(t.db, {
      projectId: project.id,
      buildIds: [build.id],
      reviewerIds: [ann.id],
      requestedById: owner.id,
    })
    await decide(bob, 'approved', ['b', 'c'])
    const mine = await decide(ann, 'approved', ['a'])
    await decide(bob, 'rejected', ['b'])
    await undo(ann, mine.undo?.id)
    const requests = await t.db
      .select()
      .from(schema.reviewRequests)
      .where(eq(schema.reviewRequests.buildId, build.id))
    expect(requests.map((r) => r.state)).toEqual(['done'])
  })
})
