import { createTestDb, seedBuild, seedMember, seedProject, seedUser } from '@circi/db/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  countBuilds,
  countBuildsInViews,
  countBuildsToReview,
  listBuildsForProject,
  listBuildsForWorkspace,
  VIEW_COUNT_LIMIT,
} from '#src/queries/index.ts'

let t: createTestDb.Result
beforeAll(async () => {
  t = await createTestDb()
})
afterAll(async () => {
  await t.close()
})

const changed = { status: 'complete', conclusion: 'changes_detected' } as const

/** Two projects with builds in every state, a member of `web` only, and another workspace's builds. */
async function seeded() {
  const first = await seedProject(t.db, { slug: 'web' })
  const docs = await seedProject(t.db, { slug: 'docs', workspace: first })
  const member = await seedMember(t.db, first.workspace.id, { projects: [first.project.id] })
  const web = first.project.id
  await seedBuild(t.db, web, { ...changed, branch: 'main', author: { login: 'octocat' } })
  await seedBuild(t.db, web, { ...changed, branch: 'fix', author: { login: 'octocat' } })
  await seedBuild(t.db, web, { ...changed, branch: 'fix', author: { userId: member.id } })
  await seedBuild(t.db, web, { ...changed, reviewStatus: 'approved' })
  await seedBuild(t.db, web, { ...changed, reviewStatus: 'rejected' })
  await seedBuild(t.db, web, { status: 'complete', conclusion: 'no_changes' })
  await seedBuild(t.db, web, { status: 'error' })
  await seedBuild(t.db, web, { status: 'expired' })
  await seedBuild(t.db, web, {})
  await seedBuild(t.db, web, { status: 'processing' })
  await seedBuild(t.db, docs.project.id, { ...changed, branch: 'main' })
  const other = await seedProject(t.db, { slug: 'web' })
  await seedBuild(t.db, other.project.id, { ...changed, branch: 'main' })
  return { workspace: first.workspace, owner: first.owner, member, web, docs: docs.project.id }
}

describe('countBuilds', () => {
  it('counts each state the dashboard shows, over every project the person may see', async () => {
    const s = await seeded()
    const count = (userId: string) =>
      countBuilds(t.db, { userId, workspaceSlug: s.workspace.slug, group: 'status' })
    const all = await count(s.owner.id)
    expect(all?.total).toBe(11)
    expect(all?.groups[0]).toEqual({ key: 'review', label: null, count: 4 })
    expect(all?.groups.slice(1).map((g) => [g.key, g.count])).toEqual(
      ['approved', 'expired', 'failed', 'no_changes', 'processing', 'rejected', 'uploading'].map(
        (key) => [key, 1],
      ),
    )
    // A member of `web` alone: the build in `docs` is in neither number.
    const own = await count(s.member.id)
    expect(own?.total).toBe(10)
    expect(own?.groups[0]).toMatchObject({ key: 'review', count: 3 })
  })

  it('groups by author, branch and project, with the filters of the list', async () => {
    const s = await seeded()
    const count = async (group: 'author' | 'branch' | 'project', userId = s.owner.id) => {
      const filters = { reviewStatus: 'pending' as const }
      const input = { userId, workspaceSlug: s.workspace.slug, filters }
      const found = await countBuilds(t.db, { ...input, group })
      const listed = await listBuildsForWorkspace(t.db, { ...input, limit: 50 })
      expect(found?.total).toBe(listed?.builds.length)
      return found?.groups
    }
    expect(await count('author')).toEqual([
      { key: 'login:octocat', label: 'octocat', count: 2 },
      { key: `member:${s.member.id}`, label: s.member.name, count: 1 },
      { key: null, label: null, count: 1 },
    ])
    expect(await count('branch')).toEqual([
      { key: 'fix', label: null, count: 2 },
      { key: 'main', label: null, count: 2 },
    ])
    expect((await count('project'))?.map((g) => [g.key, g.count])).toEqual([
      ['web', 3],
      ['docs', 1],
    ])
    expect((await count('project', s.member.id))?.map((g) => g.key)).toEqual(['web'])
  })

  it('knows no project or workspace the person may not see', async () => {
    const s = await seeded()
    const stranger = await seedUser(t.db)
    const input = { workspaceSlug: s.workspace.slug, group: 'status' as const }
    expect(await countBuilds(t.db, { ...input, userId: stranger.id })).toBeUndefined()
    const member = { ...input, userId: s.member.id }
    expect(await countBuilds(t.db, { ...member, projectSlug: 'docs' })).toBeUndefined()
    expect(await countBuilds(t.db, { ...member, projectSlug: 'nope' })).toBeUndefined()
    expect(await countBuilds(t.db, { ...member, projectSlug: 'web' })).toMatchObject({ total: 10 })
  })
})

describe('countBuildsToReview', () => {
  it('counts what waits for a decision, per project', async () => {
    const s = await seeded()
    expect(await countBuildsToReview(t.db, [s.web, s.docs])).toEqual(
      new Map([
        [s.web, 3],
        [s.docs, 1],
      ]),
    )
    expect(await countBuildsToReview(t.db, [])).toEqual(new Map())
  })
})

describe('countBuildsInViews', () => {
  it('counts each view in its own project and filters, for what the person may see', async () => {
    const s = await seeded()
    const views = [
      { id: 'review', projectSlug: null, filters: { reviewStatus: 'pending' as const } },
      { id: 'docs', projectSlug: 'docs', filters: {} },
      { id: 'none', projectSlug: 'web', filters: { text: 'nothing like it' } },
    ]
    const count = async (userId: string) =>
      (await countBuildsInViews(t.db, { userId, workspaceId: s.workspace.id, views })).map((c) => [
        c.id,
        c.count,
        c.more,
      ])
    expect(await count(s.owner.id)).toEqual([
      ['review', 4, false],
      ['docs', 1, false],
      ['none', 0, false],
    ])
    expect(await count(s.member.id)).toEqual([
      ['review', 3, false],
      ['docs', 0, false],
      ['none', 0, false],
    ])
  })

  it('stops counting past the limit, and is one statement however many views there are', async () => {
    const s = await seeded()
    for (let i = 0; i < VIEW_COUNT_LIMIT; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- build numbers are handed out in order
      await seedBuild(t.db, s.docs)
    }
    const views = Array.from({ length: 30 }, (_, i) => ({
      id: String(i),
      projectSlug: 'docs',
      filters: {},
    }))
    t.queries.reset()
    const counts = await countBuildsInViews(t.db, {
      userId: s.owner.id,
      workspaceId: s.workspace.id,
      views,
    })
    expect(t.queries.count()).toBe(1)
    expect(counts).toHaveLength(30)
    expect(counts[7]).toEqual({ id: '7', count: VIEW_COUNT_LIMIT, more: true })
  })
})

describe('the key of a group', () => {
  it('is a filter that lists exactly the builds the group counts', async () => {
    const s = await seeded()
    const u = s.member.id
    for (const author of [
      { login: 'Octocat' },
      { login: 'octocat', userId: u },
      { login: 'hubot', userId: u },
      { userId: u },
      // Logins anyone with the upload token can claim: neither joins the member's group.
      { login: `member:${u}` },
      { login: u },
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- build numbers are handed out in order
      await seedBuild(t.db, s.web, { ...changed, reviewStatus: 'approved', branch: 'Main', author })
    }
    await seedBuild(t.db, s.web, { status: 'processing', reviewStatus: 'rejected' })
    await seedBuild(t.db, s.web, {
      status: 'complete',
      conclusion: 'no_changes',
      reviewStatus: 'approved',
    })
    const scope = { userId: s.owner.id, workspaceSlug: s.workspace.slug }
    for (const group of ['status', 'author', 'branch', 'project'] as const) {
      // oxlint-disable-next-line no-await-in-loop -- four groupings
      const found = await countBuilds(t.db, { ...scope, group })
      expect(found?.groups.length).toBeGreaterThan(1)
      for (const { key, count } of found?.groups ?? []) {
        const slugs = { web: s.web, docs: s.docs } as Record<string, string>
        const filters: object =
          key === null ? { without: group } : { [group === 'status' ? 'state' : group]: key }
        // oxlint-disable-next-line no-await-in-loop -- a few groups
        const listed = await (group === 'project'
          ? listBuildsForProject(t.db, slugs[key ?? ''] ?? '', { limit: 50 })
          : listBuildsForWorkspace(t.db, { ...scope, limit: 50, filters }).then((l) => l?.builds))
        expect([group, key, listed?.length]).toEqual([group, key, count])
      }
    }
    const authors = (await countBuilds(t.db, { ...scope, group: 'author' }))?.groups
    expect(authors?.find((g) => g.key === 'login:octocat')).toMatchObject({
      label: s.member.name,
      count: 4,
    })
    expect(authors?.find((g) => g.key === `member:${u}`)?.count).toBe(2)
    expect(authors?.find((g) => g.key === `login:member:${u}`.toLowerCase())?.count).toBe(1)
  })
})

describe('thousands of saved views', () => {
  it('are counted, a bounded number in one statement', async () => {
    const s = await seeded()
    const views = Array.from({ length: 3000 }, (_, i) => ({
      id: String(i),
      projectSlug: 'docs',
      filters: {},
    }))
    const counts = await countBuildsInViews(t.db, {
      userId: s.owner.id,
      workspaceId: s.workspace.id,
      views,
    })
    expect(counts).toHaveLength(3000)
    expect(counts[2999]).toEqual({ id: '2999', count: 1, more: false })
  })
})
