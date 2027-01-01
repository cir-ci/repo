import { createTestDb, seedBuild, seedDiff, seedMember, seedProject } from '@circi/db/testing'
import { eq } from 'drizzle-orm'
import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { NotFoundError } from '#src/index.ts'
import {
  countOpenTriage,
  listTriage,
  listWorkspaceTriage,
  visibleWorkspace,
} from '#src/queries/index.ts'
import {
  assignTriageItem,
  dismissTriageItem,
  refreshTriageProblems,
  snoozeTriageItem,
  updateProjectSettings,
} from '#src/repositories/index.ts'
import * as schema from '#src/schema/index.ts'
import { imageSha } from '#src/testing/index.ts'

let t: createTestDb.Result
beforeAll(async () => {
  t = await createTestDb()
})
afterAll(async () => {
  await t.close()
})

const now = new Date('2026-03-11T12:00:00Z')

/** A project with one flaky screenshot (`home`), two with no baseline and two failed builds. */
async function troubled(projectId: string) {
  await updateProjectSettings(t.db, projectId, { flakyAfterChanges: 2 })
  const run = async (images: Record<string, string>, first = false) => {
    const build = await seedBuild(t.db, projectId, {
      branch: 'main',
      status: 'complete',
      commitTitle: 'Change the home page',
    })
    await t.db
      .update(schema.builds)
      .set({ baselineSource: first ? 'none' : 'cli' })
      .where(eq(schema.builds.id, build.id))
    for (const [name, image] of Object.entries(images)) {
      // oxlint-disable-next-line no-await-in-loop -- tiny fixed list
      await seedDiff(t.db, {
        buildId: build.id,
        name,
        status: first ? 'added' : 'changed',
        headSha256: imageSha(image),
      })
    }
  }
  await run({ home: 'A', pricing: 'P', about: 'Q' }, true)
  for (const home of ['B', 'A', 'B']) {
    // oxlint-disable-next-line no-await-in-loop -- history is made in order
    await run({ home })
  }
  await seedBuild(t.db, projectId, { branch: 'main', status: 'error' })
  await seedBuild(t.db, projectId, { branch: 'main', status: 'error' })
  await refreshTriageProblems(t.db, projectId)
}

/** `web` and `docs`, both troubled, in one workspace; a member of `web` only. */
async function seeded() {
  const web = await seedProject(t.db, { slug: 'web' })
  const docs = await seedProject(t.db, { slug: 'docs', workspace: web })
  await troubled(web.project.id)
  await troubled(docs.project.id)
  const member = await seedMember(t.db, web.workspace.id, { projects: [web.project.id] })
  return { ...web, web: web.project, docs: docs.project, member }
}

type Input = Partial<listWorkspaceTriage.Input>
const list = (s: { workspace: { slug: string } }, userId: string, over: Input = {}) =>
  listWorkspaceTriage(t.db, { userId, workspaceSlug: s.workspace.slug, now, limit: 50, ...over })
const names = (r: listWorkspaceTriage.Result | undefined) =>
  r?.items.map((i) => `${i.project.slug} ${i.key}`)

const sorted = (items: object[]) => items.map((i) => JSON.stringify(i)).toSorted()

describe('listWorkspaceTriage', () => {
  it('lists every project by kind, each item as its own queue has it', async () => {
    const s = await seeded()
    const all = await list(s, s.owner.id)
    expect(names(all)).toEqual([
      'docs home',
      'web home',
      'docs about',
      'docs pricing',
      'web about',
      'web pricing',
      'docs build:6',
      'docs build:5',
      'web build:6',
      'web build:5',
    ])
    const own = await Promise.all(
      [s.web, s.docs].map((p) => listTriage(t.db, { projectId: p.id, now })),
    )
    expect(sorted(all?.items ?? [])).toEqual(sorted(own.flatMap((q) => q.items)))
    expect(all?.items[0]).toMatchObject({
      build: { number: 4, title: 'Change the home page' },
      reason: expect.anything(),
    })
    expect(all?.next).toBeNull()
    expect(all?.counts).toEqual({
      open: { total: 10, flaky: 2, no_baseline: 4, failed: 4 },
      snoozed: 0,
      projects: [
        { slug: 'docs', name: s.docs.name, open: 5 },
        { slug: 'web', name: s.web.name, open: 5 },
      ],
    })
  })

  it('pages through everything once, whatever the page size', async () => {
    const s = await seeded()
    const whole = names(await list(s, s.owner.id))
    for (const limit of [1, 3, 10]) {
      const seen: string[] = []
      let after: listWorkspaceTriage.Cursor | undefined
      do {
        // oxlint-disable-next-line no-await-in-loop -- each page names the next
        const page = await list(s, s.owner.id, { limit, after })
        seen.push(...(names(page) ?? []))
        expect(page?.counts.open.total).toBe(10)
        after = page?.next ?? undefined
      } while (after)
      expect(seen).toEqual(whole)
    }
  })

  it('goes on after an item that was dismissed or solved since', async () => {
    const s = await seeded()
    const first = await list(s, s.owner.id, { limit: 3 })
    await dismissTriageItem(t.db, { projectId: s.docs.id, kind: 'no_baseline', key: 'about' })
    const next = await list(s, s.owner.id, { limit: 3, after: first?.next ?? undefined })
    expect(names(next)).toEqual(['docs pricing', 'web about', 'web pricing'])
    expect(next?.counts.open.total).toBe(9)
  })

  it('filters by kind, project and snoozed; the counts stay whole', async () => {
    const s = await seeded()
    await snoozeTriageItem(t.db, {
      projectId: s.web.id,
      kind: 'flaky',
      key: 'home',
      snoozeKind: 'date',
      snoozedUntil: new Date('2026-04-01T00:00:00Z'),
      snoozedAfterBuild: null,
    })
    expect(names(await list(s, s.owner.id, { kind: 'flaky' }))).toEqual(['docs home'])
    const snoozed = await list(s, s.owner.id, { snoozed: true })
    expect(names(snoozed)).toEqual(['web home'])
    expect(snoozed?.items[0]).toMatchObject({ snoozed: true, snoozeKind: 'date' })
    expect(snoozed?.counts).toMatchObject({ open: { total: 9, flaky: 1 }, snoozed: 1 })
    const docs = await list(s, s.owner.id, { projectSlug: 'docs', kind: 'failed' })
    expect(names(docs)).toEqual(['docs build:6', 'docs build:5'])
    expect(docs?.counts).toMatchObject({ open: { total: 5, flaky: 1, failed: 2 }, snoozed: 0 })
    expect(docs?.counts.projects.map((p) => [p.slug, p.open])).toEqual([
      ['docs', 5],
      ['web', 4],
    ])
  })

  it('wakes an item snoozed until the next push when that push comes, like the sidebar', async () => {
    const s = await seeded()
    await snoozeTriageItem(t.db, {
      projectId: s.web.id,
      kind: 'no_baseline',
      key: 'about',
      snoozeKind: 'next_push',
      snoozedUntil: null,
      snoozedAfterBuild: 6,
    })
    const total = async () => {
      const found = await list(s, s.owner.id)
      const sidebar = await countOpenTriage(t.db, { workspaceId: s.workspace.id, now })
      expect(found?.counts.open.total).toBe([...sidebar.values()].reduce((a, b) => a + b, 0))
      expect(found?.items).toHaveLength(found?.counts.open.total ?? -1)
      return found?.counts.open.total
    }
    expect(await total()).toBe(9)
    await seedBuild(t.db, s.web.id, { branch: 'main', status: 'processing' })
    expect(await total()).toBe(10)
  })

  it('shows who has an item', async () => {
    const s = await seeded()
    await assignTriageItem(t.db, {
      projectId: s.web.id,
      kind: 'failed',
      key: 'build:6',
      assigneeId: s.member.id,
    })
    const failed = await list(s, s.owner.id, { kind: 'failed', projectSlug: 'web' })
    expect(failed?.items.map((i) => i.assignee?.id ?? null)).toEqual([s.member.id, null])
  })

  it('asks the same number of queries for one project or many, one item or fifty', async () => {
    const s = await seeded()
    const count = async (over: Input) => {
      t.queries.reset()
      await list(s, s.owner.id, over)
      return t.queries.count()
    }
    const all = await count({})
    expect(all).toBeLessThanOrEqual(12)
    const third = await seedProject(t.db, { slug: 'third', workspace: s })
    await troubled(third.project.id)
    expect(await count({})).toBe(all)
  })
})

describe('the history a page loads', () => {
  it('is only of projects with a flaky item on it', async () => {
    const s = await seeded()
    await dismissTriageItem(t.db, { projectId: s.docs.id, kind: 'flaky', key: 'home' })
    const query = vi.spyOn(Client.prototype, 'query')
    const page = await list(s, s.owner.id)
    const asked = query.mock.calls.map((call) => JSON.stringify(call))
    query.mockRestore()
    expect(names(page)).toContain('docs about')
    const history = asked.filter((sql) => sql.includes('commit_title) as title'))
    expect(history).toHaveLength(1)
    expect(history[0]).toContain(s.web.id)
    expect(history[0]).not.toContain(s.docs.id)
  })
})

describe('what a person may not see', () => {
  const hidden = /docs|other/

  it('never lists or counts the items of a project they do not belong to', async () => {
    const s = await seeded()
    await snoozeTriageItem(t.db, {
      projectId: s.docs.id,
      kind: 'flaky',
      key: 'home',
      snoozeKind: 'date',
      snoozedUntil: new Date('2026-04-01T00:00:00Z'),
      snoozedAfterBuild: null,
    })
    for (const over of [{}, { snoozed: true }, { kind: 'failed' as const }]) {
      // oxlint-disable-next-line no-await-in-loop -- three variants of one request
      const found = await list(s, s.member.id, over)
      expect(JSON.stringify(found)).not.toMatch(hidden)
      expect(found?.counts).toEqual({
        open: { total: 5, flaky: 1, no_baseline: 2, failed: 2 },
        snoozed: 0,
        projects: [{ slug: 'web', name: s.web.name, open: 5 }],
      })
    }
  })

  it('answers the same for a hidden project as for none, by name and by cursor', async () => {
    const s = await seeded()
    expect(await list(s, s.member.id, { projectSlug: 'docs' })).toBeUndefined()
    expect(await list(s, s.member.id, { projectSlug: 'nope' })).toBeUndefined()
    const after = { projectId: s.docs.id, kind: 'flaky', key: 'home' } as const
    await expect(list(s, s.member.id, { after })).rejects.toBeInstanceOf(NotFoundError)
  })

  it("never shows another workspace's items, to its owner or to a stranger", async () => {
    const mine = await seeded()
    const other = await seedProject(t.db, { slug: 'other' })
    await troubled(other.project.id)
    const found = await list(mine, mine.owner.id)
    expect(JSON.stringify(found)).not.toMatch(/other/)
    expect(found?.counts.open.total).toBe(10)
    expect(await list(mine, other.owner.id)).toBeUndefined()
    expect(await list(mine, mine.owner.id, { projectSlug: 'other' })).toBeUndefined()
    const after = { projectId: other.project.id, kind: 'flaky', key: 'home' } as const
    await expect(list(mine, mine.owner.id, { after })).rejects.toBeInstanceOf(NotFoundError)
  })

  it('goes away with the membership', async () => {
    const s = await seeded()
    await t.db.delete(schema.projectMembers).where(eq(schema.projectMembers.userId, s.member.id))
    expect(
      await visibleWorkspace(t.db, { userId: s.member.id, workspaceSlug: s.workspace.slug }),
    ).toBeDefined()
    const found = await list(s, s.member.id)
    expect(found?.items).toEqual([])
    expect(found?.counts).toMatchObject({ open: { total: 0 }, snoozed: 0, projects: [] })
  })
})
