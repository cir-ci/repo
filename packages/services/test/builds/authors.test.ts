import { listBuildsForProject } from '@circi/db/queries'
import * as schema from '@circi/db/schema'
import { createTestDb, seedAccount, seedProject } from '@circi/db/testing'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { recordPullRequestAuthor, recordPullRequestTitle, startBuild } from '#src/index.ts'

let t: createTestDb.Result
beforeAll(async () => {
  t = await createTestDb()
})
afterAll(async () => {
  await t.close()
})

const sha = (n: number) => `abc${String(n).padStart(6, '0')}`

describe('build author', () => {
  it('matches the author to the member who linked that provider account', async () => {
    const { project, owner } = await seedProject(t.db)
    await seedAccount(t.db, { userId: owner.id, accountId: '583231' })
    const build = await startBuild(t.db, {
      projectId: project.id,
      commitSha: sha(1),
      author: { login: 'octocat', provider: 'github', providerId: '583231' },
    })
    expect(build).toMatchObject({ authorLogin: 'octocat', authorUserId: owner.id })
    const [item] = await listBuildsForProject(t.db, project.id, { limit: 1 })
    expect(item?.author).toMatchObject({ login: 'octocat', name: expect.any(String) })
  })

  it('keeps the login but no user when nobody linked that account', async () => {
    const { project } = await seedProject(t.db)
    const build = await startBuild(t.db, {
      projectId: project.id,
      commitSha: sha(2),
      author: { login: 'stranger', provider: 'github', providerId: '999' },
    })
    expect(build).toMatchObject({ authorLogin: 'stranger', authorUserId: null })
    const [item] = await listBuildsForProject(t.db, project.id, { limit: 1 })
    expect(item?.author).toEqual({ login: 'stranger', name: null, avatarUrl: null })
  })

  it('leaves the user empty when the account matches two members', async () => {
    const { project, owner, workspace } = await seedProject(t.db)
    const other = await seedProject(t.db)
    await seedAccount(t.db, { userId: owner.id, accountId: '777' })
    // Another member of the same workspace linked the same GitHub id: ambiguous.
    await t.db.insert(schema.member).values({
      id: 'member-dup',
      workspaceId: workspace.id,
      userId: other.owner.id,
      role: 'member',
      createdAt: new Date(),
    })
    await seedAccount(t.db, { userId: other.owner.id, accountId: '777' })
    const build = await startBuild(t.db, {
      projectId: project.id,
      commitSha: sha(3),
      author: { login: 'twin', providerId: '777' },
    })
    expect(build.authorUserId).toBeNull()
  })

  it('has no author when none is sent', async () => {
    const { project } = await seedProject(t.db)
    const build = await startBuild(t.db, { projectId: project.id, commitSha: sha(4) })
    expect(build).toMatchObject({ authorLogin: null, authorEmail: null, authorUserId: null })
    const [item] = await listBuildsForProject(t.db, project.id, { limit: 1 })
    expect(item?.author).toBeNull()
  })

  it("a pull request's author replaces the CI's on every build of that pull request", async () => {
    const { project, owner } = await seedProject(t.db)
    await seedAccount(t.db, { userId: owner.id, accountId: '42' })
    await startBuild(t.db, {
      projectId: project.id,
      commitSha: sha(5),
      prNumber: 7,
      author: { login: 'bot-pusher', email: 'bot@ci.test' },
    })
    await startBuild(t.db, { projectId: project.id, commitSha: sha(6), prNumber: 8 })
    const changed = await recordPullRequestAuthor(t.db, {
      projectId: project.id,
      prNumber: 7,
      login: 'alice',
      providerId: '42',
    })
    expect(changed).toBe(1)
    const rows = await t.db
      .select()
      .from(schema.builds)
      .where(eq(schema.builds.projectId, project.id))
    const pr7 = rows.find((r) => r.prNumber === 7)
    expect(pr7).toMatchObject({
      authorLogin: 'alice',
      authorEmail: null,
      authorUserId: owner.id,
    })
    expect(rows.find((r) => r.prNumber === 8)?.authorLogin).toBeNull()
  })
})

describe('build title', () => {
  it("is the pull request's, else the commit's, and searching finds it", async () => {
    const { project } = await seedProject(t.db)
    const titles = async (text?: string) =>
      (
        await listBuildsForProject(t.db, project.id, {
          limit: 10,
          order: 'oldest',
          ...(text ? { filters: { text } } : {}),
        })
      ).map((b) => b.title)
    const start = (n: number, input: object) =>
      startBuild(t.db, { projectId: project.id, commitSha: sha(n), ...input })
    await start(11, { prNumber: 7, commitTitle: 'wip' })
    await start(12, { commitTitle: 'Fix the menu' })
    await start(13, {})
    expect(await titles()).toEqual(['wip', 'Fix the menu', null])

    const of7 = { projectId: project.id, prNumber: 7 }
    expect(await recordPullRequestTitle(t.db, { ...of7, title: 'Redesign home' })).toBe(1)
    expect(await recordPullRequestTitle(t.db, { ...of7, title: 'Redesign home' })).toBe(0)
    expect(await recordPullRequestTitle(t.db, { ...of7, title: ' ' })).toBe(0)
    expect(await titles()).toEqual(['Redesign home', 'Fix the menu', null])
    expect(await titles('REDESIGN')).toEqual(['Redesign home'])
  })
})

/** A minute of one morning, as a git host tells it. */
const at = (minute: number) => `2026-05-01T10:${String(minute).padStart(2, '0')}:00Z`

/** A project and its pull request 7: builds of it, and what the git host tells about it. */
const setup = async () => {
  const { project } = await seedProject(t.db)
  const of7 = { projectId: project.id, prNumber: 7 }
  let n = 100
  return {
    start: (input: object = {}) => startBuild(t.db, { ...of7, commitSha: sha((n += 1)), ...input }),
    told: (title: string, updatedAt?: string) =>
      recordPullRequestTitle(t.db, { ...of7, title, ...(updatedAt ? { updatedAt } : {}) }),
    titles: async () =>
      (await listBuildsForProject(t.db, project.id, { limit: 20, order: 'oldest' })).map(
        (b) => b.title,
      ),
  }
}

describe("a pull request's title from the git host", () => {
  it('wins over what an old CI job sent again says, and later builds take it', async () => {
    const { start, told, titles } = await setup()
    await start({ prTitle: 'Old' })
    await told('Renamed', at(5))
    await start({ prTitle: 'Old' })
    await start()
    expect(await titles()).toEqual(['Renamed', 'Renamed', 'Renamed'])
  })

  it('is not replaced by an older event that arrives late', async () => {
    const { start, told, titles } = await setup()
    await start()
    await told('Renamed', at(5))
    expect(await told('Old', at(1))).toBe(0)
    expect(await told('No time', undefined)).toBe(0)
    expect(await titles()).toEqual(['Renamed'])
    // The same moment counts as news: hosts tell the time in seconds.
    expect(await told('Renamed again', at(5))).toBe(1)
    await told('Newest', at(6))
    expect(await titles()).toEqual(['Newest'])
  })

  it("gives a build that missed it the newest title, not a late event's", async () => {
    const { start, told, titles } = await setup()
    await start()
    await told('Renamed', at(5))
    const late = await start()
    await t.db
      .update(schema.builds)
      .set({ prTitle: null, prTitleUpdatedAt: null })
      .where(eq(schema.builds.id, late.id))
    expect(await told('Old', at(1))).toBe(1)
    expect(await titles()).toEqual(['Renamed', 'Renamed'])
  })

  it('without a time still counts when the host told nothing better', async () => {
    const { start, told, titles } = await setup()
    await start({ prTitle: 'From CI' })
    await told('From the host')
    await start({ prTitle: 'From CI' })
    expect(await titles()).toEqual(['From the host', 'From the host'])
  })

  it('is the only one other builds take: what CI claimed stays on its own build', async () => {
    const { start, titles } = await setup()
    await start({ prTitle: 'EVIL', fromFork: true })
    await start({ commitTitle: 'Fix the menu' })
    expect(await titles()).toEqual(['EVIL', 'Fix the menu'])
  })
})

describe('a parallel build', () => {
  it('takes the titles its first shard did not know from a later one', async () => {
    const { project } = await seedProject(t.db)
    const shard = (input: object) =>
      startBuild(t.db, {
        projectId: project.id,
        commitSha: sha(200),
        prNumber: 7,
        parallel: { nonce: 'n', total: 3 },
        ...input,
      })
    const first = await shard({})
    const second = await shard({ prTitle: 'Redesign', commitTitle: 'wip' })
    expect(second).toMatchObject({ id: first.id, prTitle: 'Redesign', commitTitle: 'wip' })
    const third = await shard({ prTitle: 'Other', commitTitle: 'other' })
    expect(third).toMatchObject({ prTitle: 'Redesign', commitTitle: 'wip' })
  })
})
