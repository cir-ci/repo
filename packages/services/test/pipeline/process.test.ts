import { getBuild, getBuildDetail, getFile, listBuildsForProject } from '@circi/db/queries'
import {
  createBuild,
  listBuildDiffs,
  listBuildScreenshots,
  markFileVerified,
  planUploads,
} from '@circi/db/repositories'
import {
  builds,
  files,
  projects,
  reviews,
  screenshotDiffs,
  screenshots,
  snapshotReviews,
} from '@circi/db/schema'
import { createTestDb, seedProject } from '@circi/db/testing'
import {
  InvalidImageError,
  type diffImages,
  type makeThumbnail,
  type readPngInfo,
} from '@circi/diff'
import { contentKey, FsStorage } from '@circi/storage'
import { sha256, useTempDir } from '@circi/testing'
import { aliasedTable, eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  createLoader,
  finalizeBuild,
  processBuild,
  requeueBuild,
  reviewBuild,
  reviewBuilds,
  reviewBuildUndoable,
  reviewSnapshotsUndoable,
  undoAction,
} from '#src/index.ts'

let t: createTestDb.Result
const tempDir = useTempDir('circi-pipeline')
let storage: FsStorage

beforeAll(async () => {
  t = await createTestDb()
  storage = new FsStorage({ path: tempDir.path })
})
afterAll(async () => {
  await t.close()
})

/** The image functions, faked and counted: the bytes here are labels, not PNGs. */
function fakeDiff(unreadable: string[] = []) {
  const calls = { readPngInfo: 0, makeThumbnail: 0, diffImages: 0 }
  const diff = {
    readPngInfo: async (png: Buffer): Promise<readPngInfo.Info> => {
      calls.readPngInfo += 1
      if (unreadable.includes(png.toString())) throw new InvalidImageError('not a PNG')
      return { width: 40, height: 30 }
    },
    makeThumbnail: async (png: Buffer): Promise<makeThumbnail.Result> => {
      calls.makeThumbnail += 1
      return { webp: Buffer.from(`thumb:${png.toString()}`), width: 4, height: 3 }
    },
    diffImages: async (base: Buffer, head: Buffer): Promise<diffImages.Result> => {
      calls.diffImages += 1
      return {
        base: { width: 40, height: 30 },
        head: { width: 40, height: 30 },
        width: 40,
        height: 30,
        sizeChanged: false,
        changedPixels: 1,
        score: 0.001,
        changed: true,
        diffPng: Buffer.from(`diff:${base.toString()}:${head.toString()}`),
        where: { footprint: '9'.padEnd(360, '0'), areas: [[0, 0, 0.5, 0.25]] },
        ignoredChangedPixels: 0,
        ignoredRegions: [],
      }
    },
  }
  return { diff, calls }
}

async function uploadBuild(
  projectId: string,
  build: {
    commitSha: string
    branch: string
    name?: string
    prNumber?: number
    ancestorShas?: string[]
  },
  shots: Record<string, string>,
) {
  const created = await createBuild(t.db, { projectId, ...build })
  const entries = Object.entries(shots).map(([name, text]) => ({
    name,
    bytes: Buffer.from(text),
  }))
  const planned = await planUploads(t.db, {
    buildId: created.id,
    kind: 'screenshot',
    files: entries.map((e) => ({
      sha256: sha256(e.bytes),
      size: e.bytes.length,
      contentType: 'image/png',
    })),
    storageKeyFor: (s) => contentKey(s),
  })
  await Promise.all(
    planned.map(async (p) => {
      const bytes = entries.find((e) => sha256(e.bytes) === p.sha256)?.bytes
      if (!bytes) throw new Error('planned file not in the build')
      await storage.put(p.storageKey, bytes, { expectedSha256: p.sha256 })
      await markFileVerified(t.db, p.sha256, { size: bytes.length })
    }),
  )
  await finalizeBuild(t.db, {
    buildId: created.id,
    screenshots: entries.map((e) => ({ name: e.name, sha256: sha256(e.bytes) })),
  })
  return created
}

describe('where a screenshot changed', () => {
  it('is stored with the diff, and lists show the first three changed screenshots', async () => {
    const { project, owner } = await seedProject(t.db)
    const names = ['a', 'b', 'c', 'd', 'same', 'zgone']
    const shots = (v: string) =>
      Object.fromEntries(names.map((n) => [n, n === 'same' ? n : `${n}:${v}`]))
    const first = await uploadBuild(
      project.id,
      { commitSha: 'aaa1001', branch: 'main' },
      shots('one'),
    )
    await processBuild({ db: t.db, storage, diff: fakeDiff().diff }, first.id)
    await reviewBuild(t.db, { buildId: first.id, userId: owner.id, state: 'approved' })
    const { zgone: _gone, ...second } = shots('two')
    const next = await uploadBuild(
      project.id,
      { commitSha: 'aaa1002', branch: 'fix', ancestorShas: ['aaa1001'] },
      { ...second, aa: 'new' },
    )
    await processBuild({ db: t.db, storage, diff: fakeDiff().diff }, next.id)

    const footprint = '9'.padEnd(360, '0')
    const [listed, before] = await listBuildsForProject(t.db, project.id, { limit: 2 })
    expect(listed?.preview).toEqual([
      { name: 'a', status: 'changed', footprint },
      { name: 'aa', status: 'added', footprint: null },
      { name: 'b', status: 'changed', footprint },
    ])
    expect(before?.preview.map((p) => p.status)).toEqual(['added', 'added', 'added'])
    const detail = await getBuildDetail(t.db, project.id, next.number)
    const where = detail?.diffs.map((d) => [d.name, d.footprint, d.changedAreas])
    const changed = [footprint, [[0, 0, 0.5, 0.25]]]
    expect(where).toEqual([
      ['a', ...changed],
      ['aa', null, null],
      ['b', ...changed],
      ['c', ...changed],
      ['d', ...changed],
      ['same', null, null],
      ['zgone', null, null],
    ])
  })
})

describe('processBuild image work', () => {
  it('does no image work for screenshots whose files were already processed', async () => {
    const { project, owner } = await seedProject(t.db)
    const shots = { home: 'home-bytes', login: 'login-bytes', same: 'home-bytes' }

    const first = fakeDiff()
    const b1 = await uploadBuild(project.id, { commitSha: 'aaa0001', branch: 'main' }, shots)
    await processBuild({ db: t.db, storage, diff: first.diff }, b1.id)
    await reviewBuild(t.db, { buildId: b1.id, userId: owner.id, state: 'approved' })
    // Two distinct files among three screenshots: each is read and encoded once.
    expect(first.calls).toEqual({ readPngInfo: 2, makeThumbnail: 2, diffImages: 0 })
    expect(await getFile(t.db, sha256(Buffer.from('home-bytes')))).toMatchObject({
      width: 40,
      height: 30,
      thumbnailSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
    })

    const second = fakeDiff()
    const get = vi.spyOn(storage, 'get')
    const b2 = await uploadBuild(
      project.id,
      { commitSha: 'aaa0002', branch: 'main', ancestorShas: ['aaa0001'] },
      shots,
    )
    await processBuild({ db: t.db, storage, diff: second.diff }, b2.id)
    // Identical files: no download, no decode, no encode, no pixel diff.
    expect(second.calls).toEqual({ readPngInfo: 0, makeThumbnail: 0, diffImages: 0 })
    expect(get).not.toHaveBeenCalled()
    get.mockRestore()

    // The screenshots still carry the thumbnail, copied from their file.
    const shotsOf = await listBuildScreenshots(t.db, b2.id)
    expect(shotsOf).toHaveLength(3)
    expect(shotsOf.every((s) => s.thumbnailSha256)).toBe(true)
    expect(await getBuild(t.db, b2.id)).toMatchObject({ conclusion: 'no_changes' })
  })

  it('writes the outcomes of changed pairs in a batch', async () => {
    const { project, owner } = await seedProject(t.db)
    const names = Array.from({ length: 12 }, (_, i) => `shot-${i}`)
    const before = Object.fromEntries(names.map((n) => [n, `${n}-v1`]))
    const after = Object.fromEntries(names.map((n) => [n, `${n}-v2`]))
    const f = fakeDiff()
    const b1 = await uploadBuild(project.id, { commitSha: 'bbb0001', branch: 'main' }, before)
    await processBuild({ db: t.db, storage, diff: f.diff, concurrency: 3 }, b1.id)
    await reviewBuild(t.db, { buildId: b1.id, userId: owner.id, state: 'approved' })
    const b2 = await uploadBuild(
      project.id,
      { commitSha: 'bbb0002', branch: 'main', ancestorShas: ['bbb0001'] },
      after,
    )
    await processBuild({ db: t.db, storage, diff: f.diff, concurrency: 3 }, b2.id)
    expect(f.calls.diffImages).toBe(12)
    const rows = await listBuildDiffs(t.db, b2.id)
    expect(rows).toHaveLength(12)
    expect(rows.every((r) => r.status === 'changed' && r.jobStatus === 'done')).toBe(true)
    expect(rows.every((r) => r.changedPixels === 1 && r.diffFileSha256)).toBe(true)
  })
})

describe('processBuild with unreadable screenshots', () => {
  it('lets go of the baseline bytes of a pair whose head is unreadable', async () => {
    const { project, owner } = await seedProject(t.db)
    const b1 = await uploadBuild(
      project.id,
      { commitSha: 'ccc0001', branch: 'main' },
      { a: 'shared-base', b: 'shared-base' },
    )
    await processBuild({ db: t.db, storage, diff: fakeDiff().diff }, b1.id)
    await reviewBuild(t.db, { buildId: b1.id, userId: owner.id, state: 'approved' })

    // Both pairs read the same base file; the second one's head can't be read.
    const b2 = await uploadBuild(
      project.id,
      { commitSha: 'ccc0002', branch: 'feature', ancestorShas: ['ccc0001'] },
      { a: 'new-a', b: 'broken' },
    )
    let seen: { size(): number; peak(): number } | undefined
    await processBuild(
      {
        db: t.db,
        storage,
        diff: fakeDiff(['broken']).diff,
        concurrency: 1,
        onLoader: (l) => (seen = l),
      },
      b2.id,
    )
    const rows = await listBuildDiffs(t.db, b2.id)
    expect(rows.map((r) => [r.name, r.status])).toEqual([
      ['a', 'changed'],
      ['b', 'failed'],
    ])
    expect(seen?.size()).toBe(0)
  })

  it('treats a screenshot whose baseline is unreadable as added, not failed', async () => {
    const { project, owner } = await seedProject(t.db)
    const f1 = fakeDiff(['bad-bytes'])
    const b1 = await uploadBuild(
      project.id,
      { commitSha: 'ddd0001', branch: 'main' },
      { home: 'bad-bytes', other: 'other-bytes' },
    )
    await processBuild({ db: t.db, storage, diff: f1.diff }, b1.id)
    expect((await listBuildDiffs(t.db, b1.id)).map((r) => [r.name, r.status])).toEqual([
      ['home', 'failed'],
      ['other', 'added'],
    ])
    await reviewBuild(t.db, { buildId: b1.id, userId: owner.id, state: 'approved' })

    // The next build resolves b1 as its baseline; home is readable now.
    const f2 = fakeDiff(['bad-bytes'])
    const b2 = await uploadBuild(
      project.id,
      { commitSha: 'ddd0002', branch: 'feature', ancestorShas: ['ddd0001'] },
      { home: 'fine-bytes', other: 'other-bytes' },
    )
    await processBuild({ db: t.db, storage, diff: f2.diff }, b2.id)
    expect((await getBuild(t.db, b2.id))?.baseBuildId).toBe(b1.id)
    expect((await listBuildDiffs(t.db, b2.id)).map((r) => [r.name, r.status])).toEqual([
      ['home', 'added'],
      ['other', 'unchanged'],
    ])
    expect(f2.calls.diffImages).toBe(0)
  })

  it('does not auto-approve a default-branch build that has an unreadable screenshot', async () => {
    const { project, owner } = await seedProject(t.db)
    const b1 = await uploadBuild(
      project.id,
      { commitSha: 'eee0001', branch: 'main' },
      { home: 'home-v1', login: 'login-v1' },
    )
    await processBuild({ db: t.db, storage, diff: fakeDiff().diff }, b1.id)
    await reviewBuild(t.db, { buildId: b1.id, userId: owner.id, state: 'approved' })

    const good = await uploadBuild(
      project.id,
      { commitSha: 'eee0002', branch: 'main', ancestorShas: ['eee0001'] },
      { home: 'home-v2', login: 'login-v1' },
    )
    await processBuild({ db: t.db, storage, diff: fakeDiff().diff }, good.id)
    expect(await getBuild(t.db, good.id)).toMatchObject({ reviewStatus: 'approved' })

    const broken = await uploadBuild(
      project.id,
      { commitSha: 'eee0003', branch: 'main', ancestorShas: ['eee0002'] },
      { home: 'home-v3', login: 'login-broken' },
    )
    await processBuild({ db: t.db, storage, diff: fakeDiff(['login-broken']).diff }, broken.id)
    expect(await getBuild(t.db, broken.id)).toMatchObject({
      conclusion: 'changes_detected',
      reviewStatus: 'pending',
    })
  })
})

describe('processBuild when the store lost an image', () => {
  it('asks a person about a screenshot whose baseline is lost, and for the image again', async () => {
    const { project, owner } = await seedProject(t.db)
    const run = async (id: string) => processBuild({ db: t.db, storage, diff: fakeDiff().diff }, id)
    const statuses = async (id: string) =>
      (await listBuildDiffs(t.db, id)).map((r) => [r.name, r.status])
    const b1 = await uploadBuild(
      project.id,
      { commitSha: 'fff0001', branch: 'main' },
      { damaged: 'damaged-v1', gone: 'gone-v1', ok: 'ok-v1' },
    )
    await run(b1.id)
    await reviewBuild(t.db, { buildId: b1.id, userId: owner.id, state: 'approved' })
    const keyOf = async (text: string) => {
      const file = await getFile(t.db, sha256(Buffer.from(text)))
      if (!file) throw new Error(`no file for ${text}`)
      return file.storageKey
    }
    await storage.delete(await keyOf('gone-v1'))
    await storage.put(await keyOf('damaged-v1'), Buffer.from(''))

    const b2 = await uploadBuild(
      project.id,
      { commitSha: 'fff0002', branch: 'main', ancestorShas: ['fff0001'] },
      { damaged: 'damaged-v2', gone: 'gone-v2', ok: 'ok-v2' },
    )
    expect(await run(b2.id)).toMatchObject({ status: 'complete', autoApproved: false })
    expect(await statuses(b2.id)).toEqual([
      ['damaged', 'changed'],
      ['gone', 'changed'],
      ['ok', 'changed'],
    ])
    // They need a decision of their own, and once approved they are the new baseline.
    await reviewBuild(t.db, { buildId: b2.id, userId: owner.id, state: 'approved' })
    const after = await uploadBuild(
      project.id,
      { commitSha: 'fff0006', branch: 'main', ancestorShas: ['fff0002'] },
      { damaged: 'damaged-v2', gone: 'gone-v2', ok: 'ok-v2' },
    )
    await run(after.id)
    expect(await getBuild(t.db, after.id)).toMatchObject({ conclusion: 'no_changes' })
    expect(await getFile(t.db, sha256(Buffer.from('gone-v1')))).toMatchObject({ status: 'pending' })

    // The next build with the old images uploads them again, and everything can be compared.
    const b3 = await uploadBuild(
      project.id,
      { commitSha: 'fff0003', branch: 'feature', ancestorShas: ['fff0001'] },
      { damaged: 'damaged-v1', gone: 'gone-v1', ok: 'ok-v2' },
    )
    expect(await getFile(t.db, sha256(Buffer.from('gone-v1')))).toMatchObject({
      status: 'verified',
    })
    const b4 = await uploadBuild(
      project.id,
      { commitSha: 'fff0004', branch: 'feature', ancestorShas: ['fff0001'] },
      { damaged: 'damaged-v3', gone: 'gone-v3', ok: 'ok-v1' },
    )
    await run(b3.id)
    await run(b4.id)
    expect(await statuses(b4.id)).toEqual([
      ['damaged', 'changed'],
      ['gone', 'changed'],
      ['ok', 'unchanged'],
    ])
  })

  it('fails the screenshot when its own image is lost along with the baseline', async () => {
    const { project, owner } = await seedProject(t.db)
    const run = async (id: string) => processBuild({ db: t.db, storage, diff: fakeDiff().diff }, id)
    const lose = async (text: string) => {
      const file = await getFile(t.db, sha256(Buffer.from(text)))
      await storage.delete(file?.storageKey ?? '')
    }
    const b1 = await uploadBuild(
      project.id,
      { commitSha: 'fff0007', branch: 'main' },
      { home: 'both-v1' },
    )
    await run(b1.id)
    await reviewBuild(t.db, { buildId: b1.id, userId: owner.id, state: 'approved' })
    const seen = await uploadBuild(
      project.id,
      { commitSha: 'fff0008', branch: 'other' },
      { home: 'both-v2' },
    )
    await run(seen.id)
    const b2 = await uploadBuild(
      project.id,
      { commitSha: 'fff0009', branch: 'main', ancestorShas: ['fff0007'] },
      { home: 'both-v2' },
    )
    await lose('both-v1')
    await lose('both-v2')
    await run(b2.id)
    expect(await listBuildDiffs(t.db, b2.id)).toMatchObject([{ name: 'home', status: 'failed' }])
  })

  it('fails a new screenshot whose own image is lost before it was read', async () => {
    const { project } = await seedProject(t.db)
    const build = await uploadBuild(
      project.id,
      { commitSha: 'fff0005', branch: 'main' },
      { lost: 'lost-head', ok: 'fine-head' },
    )
    const file = await getFile(t.db, sha256(Buffer.from('lost-head')))
    await storage.delete(file?.storageKey ?? '')
    await processBuild({ db: t.db, storage, diff: fakeDiff().diff }, build.id)
    expect(await listBuildDiffs(t.db, build.id)).toMatchObject([
      { name: 'lost', status: 'failed', errorMessage: expect.stringMatching(/Run CI again/) },
      { name: 'ok', status: 'added' },
    ])
  })
})

/** The same numbers in every run (mulberry32), so a failing sequence fails again. */
function randomFrom(seed: number) {
  let state = seed
  const next = () => {
    state = (state + 0x6d2b79f5) | 0
    let x = Math.imul(state ^ (state >>> 15), 1 | state)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4_294_967_296
  }
  return <T>(items: readonly T[]): T | undefined => items[Math.floor(next() * items.length)]
}

/** To make one choice more likely. */
const many = <T>(item: T, times: number): T[] => Array.from({ length: times }, () => item)

/** A project with `a` and `b` approved on main, and what a pull request can do to them. */
async function decisionWorld(settings: { autoApproveNoChanges?: boolean } = {}) {
  const { project, owner } = await seedProject(t.db)
  const run = async (id: string) => processBuild({ db: t.db, storage, diff: fakeDiff().diff }, id)
  const who = { userId: owner.id, projectId: project.id }
  let commits = 0
  let prNumber = 4
  const upload = async (
    kind: 'main' | 'pr' | 'other' | 'queue',
    a: string,
    { b = 'b-v1', commit, fromFirst }: { b?: string; commit?: string; fromFirst?: boolean } = {},
  ) => {
    commits += 1
    const commitSha = commit ?? `c0de${String(commits).padStart(4, '0')}`
    const at = {
      main: { branch: 'main' },
      pr: { branch: `feature-${prNumber}`, prNumber },
      other: { branch: `other-${prNumber}`, prNumber: prNumber + 1000 },
      queue: { branch: `gh-readonly-queue/main/pr-${prNumber}-abc`, prNumber },
    }[kind]
    const ancestors = fromFirst ? { ancestorShas: ['c0de0001'] } : {}
    return (await uploadBuild(project.id, { commitSha, ...at, ...ancestors }, { a, b })).id
  }
  const decide = async (buildId: string, state: 'approved' | 'rejected') =>
    (await reviewBuildUndoable(t.db, { ...who, buildId, state })).undo?.id
  const undo = async (id: string | undefined) => undoAction(t.db, { ...who, id: id ?? '' })
  const status = async (...ids: string[]) =>
    Promise.all(ids.map(async (id) => (await getBuild(t.db, id))?.reviewStatus))
  const built = async (...input: Parameters<typeof upload>) => {
    const id = await upload(...input)
    await run(id)
    return id
  }
  await t.db
    .update(projects)
    .set({ autoApproveDefaultBranch: false, ...settings })
    .where(eq(projects.id, project.id))
  await decide(await built('main', 'a-v1'), 'approved')
  const nextPullRequest = () => {
    prNumber += 1
  }
  return { project, who, run, upload, built, decide, undo, status, nextPullRequest }
}

/**
 * What is wrong with the decisions of these builds: there must be nothing. Every changed
 * screenshot of an approved build has a live approval on that build, and each one that was taken
 * over names a live decision that a person made, says the same, and was about the same images.
 * Builds of main keep what they took over, so only those in `finished` are looked at.
 */
async function unsound(ids: string[], finished: string[] = []): Promise<string[]> {
  const all = await t.db.select().from(builds).where(inArray(builds.id, ids))
  const base = aliasedTable(screenshots, 'base')
  const head = aliasedTable(screenshots, 'head')
  const [diffs, decisions, whole] = await Promise.all([
    t.db
      .select({ d: screenshotDiffs, base: base.fileSha256, head: head.fileSha256 })
      .from(screenshotDiffs)
      .leftJoin(base, eq(base.id, screenshotDiffs.baseScreenshotId))
      .leftJoin(head, eq(head.id, screenshotDiffs.headScreenshotId))
      .where(inArray(screenshotDiffs.buildId, ids)),
    t.db.select().from(snapshotReviews).where(inArray(snapshotReviews.buildId, ids)),
    t.db.select().from(reviews).where(inArray(reviews.buildId, ids)).orderBy(reviews.createdAt),
  ])
  const seen = new Map(
    diffs.map((r) => [`${r.d.buildId} ${r.d.name}`, `${r.d.status} ${r.base} ${r.head}`]),
  )
  const problems: string[] = []
  for (const build of all) {
    if (build.status !== 'complete') continue
    if (build.branch === 'main' && !finished.includes(build.id)) continue
    const own = decisions.filter((d) => d.buildId === build.id && d.supersededAt === null)
    const say = (name: string, what: string) => problems.push(`#${build.number} ${name}: ${what}`)
    for (const d of own.filter((o) => o.source === 'rerun')) {
      const from = decisions.find((o) => o.id === d.inheritedFrom)
      if (!from) say(d.snapshotName, 'names no source')
      else if (from.supersededAt !== null) say(d.snapshotName, 'its source was taken back')
      else if (from.source !== 'ui') say(d.snapshotName, 'its source is not a person')
      else if (from.decision !== d.decision) say(d.snapshotName, 'its source says otherwise')
      else if (
        seen.get(`${from.buildId} ${from.snapshotName}`) !==
        seen.get(`${build.id} ${d.snapshotName}`)
      )
        say(d.snapshotName, 'its source saw something else')
    }
    if (build.reviewStatus !== 'approved') continue
    const mine = diffs.filter((r) => r.d.buildId === build.id)
    if (build.conclusion === 'no_changes') {
      const last = whole.findLast((r) => r.buildId === build.id && r.state === 'approved')
      const from = last?.source === 'rerun' ? whole.find((r) => r.id === last.inheritedFrom) : last
      const at = all.find((b) => b.id === from?.buildId)
      if (from?.source !== 'ui' || from.state !== 'approved') say('all', 'no person approved it')
      else if (at?.reviewStatus !== 'approved') say('all', 'its source was taken back')
      else if (
        mine.some(({ d }) => seen.get(`${at.id} ${d.name}`) !== seen.get(`${build.id} ${d.name}`))
      )
        say('all', 'its source saw something else')
      continue
    }
    for (const { d } of mine) {
      if (d.status === 'unchanged' || d.status === 'failed') continue
      if (!own.some((o) => o.snapshotName === d.name && o.decision === 'approved'))
        say(d.name, 'has no live approval')
    }
  }
  return problems
}

describe('decisions that builds take over from one another', () => {
  it.each(['before', 'while', 'after'])(
    'reaches the whole chain when the first one is rejected %s one of them is run again',
    async (when) => {
      const w = await decisionWorld()
      const first = await w.built('pr', 'a-v2')
      await w.decide(first, 'approved')
      const second = await w.built('pr', 'a-v2')
      const queued = await w.built('queue', 'a-v2')
      expect(await w.status(second, queued)).toEqual(['approved', 'approved'])
      if (when === 'before') await w.decide(first, 'rejected')
      await requeueBuild(t.db, second)
      if (when === 'while') await w.decide(first, 'rejected')
      await w.run(second)
      if (when === 'after') await w.decide(first, 'rejected')
      expect(await w.status(second, queued)).not.toContain('approved')
      expect(await w.status(await w.built('pr', 'a-v2'))).not.toContain('approved')
    },
  )

  it('takes it back from every build when a later one of the chain is rejected', async () => {
    const w = await decisionWorld()
    const first = await w.built('pr', 'a-v2')
    await w.decide(first, 'approved')
    const second = await w.built('pr', 'a-v2')
    const queued = await w.built('queue', 'a-v2')
    await w.decide(second, 'rejected')
    expect(await w.status(first, second, queued)).toEqual(['approved', 'rejected', 'pending'])
  })

  it('makes a decision someone agrees with their own, until that is undone', async () => {
    const w = await decisionWorld()
    const first = await w.built('pr', 'a-v2')
    await w.decide(first, 'approved')
    const second = await w.built('pr', 'a-v2')
    const undo = await w.decide(second, 'approved')
    await w.decide(first, 'rejected')
    expect(await w.status(second)).toEqual(['approved'])
    await w.undo(undo)
    expect(await w.status(second)).toEqual(['pending'])
  })

  it('takes it back from every build when the one a person decided on is run again', async () => {
    const w = await decisionWorld()
    const first = await w.built('pr', 'a-v2')
    await w.decide(first, 'approved')
    const queued = await w.built('queue', 'a-v2')
    await requeueBuild(t.db, first)
    expect(await w.status(first, queued)).toEqual(['pending', 'pending'])
    await w.run(first)
    expect(await w.status(first, queued)).toEqual(['pending', 'pending'])
  })

  it('takes nothing over from a merged build whose own source was taken back', async () => {
    const w = await decisionWorld()
    const first = await w.built('pr', 'a-v2')
    await w.decide(first, 'approved')
    const commitSha = (await getBuild(t.db, first))?.commitSha
    const merged = await w.built('main', 'a-v2', { commit: commitSha })
    await requeueBuild(t.db, first)
    expect(await w.status(merged)).toEqual(['approved'])
    // Branched off before the merge, so compared with what the merged one was compared with.
    const again = await w.built('pr', 'a-v2', { commit: commitSha, fromFirst: true })
    expect(await listBuildDiffs(t.db, again)).toContainEqual(
      expect.objectContaining({ name: 'a', status: 'changed' }),
    )
    expect(await w.status(again)).toEqual(['pending'])
  })

  it('gives builds back what they lost to a decision that is undone', async () => {
    const w = await decisionWorld()
    const first = await w.built('pr', 'a-v2')
    await w.decide(first, 'approved')
    const second = await w.built('pr', 'a-v2')
    const queued = await w.built('queue', 'a-v2')
    const rejected = await w.decide(second, 'rejected')
    // Pushing something else in the meantime doesn't end the approval of what was there before.
    await w.built('pr', 'a-v3')
    expect(await w.status(first, second, queued)).toEqual(['approved', 'rejected', 'pending'])
    await w.undo(rejected)
    expect(await w.status(first, second, queued)).toEqual(['approved', 'approved', 'approved'])
    expect(await unsound([first, second, queued])).toEqual([])
    await w.decide(first, 'rejected')
    expect(await w.status(second, queued)).toEqual(['pending', 'pending'])
  })

  it('gives nothing back once someone else said otherwise', async () => {
    const w = await decisionWorld()
    const first = await w.built('pr', 'a-v2')
    await w.decide(first, 'approved')
    const second = await w.built('pr', 'a-v2')
    const queued = await w.built('queue', 'a-v2')
    const rejected = await w.decide(second, 'rejected')
    await w.decide(first, 'rejected')
    await w.undo(rejected)
    expect(await w.status(first, second, queued)).toEqual(['rejected', 'pending', 'pending'])
  })

  it('does the same for builds with no changes that a person approves', async () => {
    const w = await decisionWorld({ autoApproveNoChanges: false })
    const first = await w.built('pr', 'a-v1')
    await w.decide(first, 'approved')
    const second = await w.built('pr', 'a-v1')
    const queued = await w.built('queue', 'a-v1')
    expect(await w.status(second, queued)).toEqual(['approved', 'approved'])
    // Taking back only the confirmation leaves the approval it confirmed.
    await w.undo(await w.decide(second, 'approved'))
    expect(await w.status(first, second, queued)).toEqual(['approved', 'approved', 'approved'])
    for (const build of [second, first]) {
      // oxlint-disable-next-line no-await-in-loop -- one after the other
      const rejected = await w.decide(build, 'rejected')
      // oxlint-disable-next-line no-await-in-loop
      expect(await w.status(queued)).toEqual(['pending'])
      // oxlint-disable-next-line no-await-in-loop
      await w.undo(rejected)
      // oxlint-disable-next-line no-await-in-loop
      expect(await w.status(first, second, queued)).toEqual(['approved', 'approved', 'approved'])
    }
    expect(await unsound([first, second, queued])).toEqual([])
  })

  it('refuses to undo an approval that was replaced after another run', async () => {
    const w = await decisionWorld({ autoApproveNoChanges: false })
    const first = await w.built('pr', 'a-v1')
    const old = await w.decide(first, 'approved')
    await requeueBuild(t.db, first)
    await w.run(first)
    await w.decide(first, 'approved')
    const queued = await w.built('queue', 'a-v1')
    await expect(w.undo(old)).rejects.toThrow(/can't be undone/)
    expect(await w.status(first, queued)).toEqual(['approved', 'approved'])
  })

  it('restores no approval from before its build was run again', async () => {
    const w = await decisionWorld({ autoApproveNoChanges: false })
    const first = await w.built('pr', 'a-v1')
    await w.decide(first, 'approved')
    const second = await w.built('pr', 'a-v1')
    const rejected = await w.decide(second, 'rejected')
    await requeueBuild(t.db, first)
    await w.run(first)
    const again = await w.decide(first, 'approved')
    await w.undo(rejected)
    await w.undo(again)
    expect(await w.status(first, second)).toEqual(['pending', 'pending'])
  })

  it('leaves the default branch alone, and says so', async () => {
    const w = await decisionWorld()
    const first = await w.built('pr', 'a-v2')
    await w.decide(first, 'approved')
    const commitSha = (await getBuild(t.db, first))?.commitSha ?? ''
    const merged = await uploadBuild(
      w.project.id,
      { commitSha, branch: 'main' },
      { a: 'a-v2', b: 'b-v1' },
    )
    await w.run(merged.id)
    expect(await w.status(merged.id)).toEqual(['approved'])
    const { keptOnDefaultBranch } = await reviewBuildUndoable(t.db, {
      ...w.who,
      buildId: first,
      state: 'rejected',
    })
    expect(keptOnDefaultBranch).toEqual([merged.number])
    expect(await w.status(merged.id)).toEqual(['approved'])
  })

  it('looks further back when the newest build has no decision a person made', async () => {
    const w = await decisionWorld()
    const first = await w.built('pr', 'a-v2')
    await w.decide(first, 'approved')
    const second = await w.built('pr', 'a-v2')
    // As a release that didn't record where a decision came from left it.
    await t.db
      .update(snapshotReviews)
      .set({ inheritedFrom: null })
      .where(eq(snapshotReviews.buildId, second))
    expect(await w.status(await w.built('pr', 'a-v2'))).toEqual(['approved'])
  })

  it('finishes two builds of a pull request at once', async () => {
    const w = await decisionWorld()
    await w.decide(await w.built('pr', 'a-v2'), 'approved')
    for (let i = 0; i < 12; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one pair after the other
      const pair = [await w.upload('pr', 'a-v2'), await w.upload('queue', 'a-v2')]
      // oxlint-disable-next-line no-await-in-loop
      await Promise.all(pair.map(w.run))
      // oxlint-disable-next-line no-await-in-loop
      expect(await w.status(...pair)).toEqual(['approved', 'approved'])
    }
  })

  it('decides builds of several names in bulk, whatever else is going on', async () => {
    const w = await decisionWorld()
    const upload = async (name: string, i: number) => {
      const at = { commitSha: `b01d${String(i).padStart(4, '0')}`, branch: 'main', name }
      return (await uploadBuild(w.project.id, at, { a: `a-bulk-${i}` })).id
    }
    const names = ['web', 'docs', 'admin', 'mail']
    const bulk = async (buildIds: string[]) =>
      reviewBuilds(t.db, { ...w.who, buildIds, state: 'approved' })
    for (let i = 0; i < 6; i += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one round after the other
      const ids = await Promise.all(names.map(async (name) => upload(name, i)))
      // oxlint-disable-next-line no-await-in-loop
      const next = await Promise.all(names.map(async (name) => upload(name, i + 100)))
      // oxlint-disable-next-line no-await-in-loop
      await Promise.all(ids.map(w.run))
      // oxlint-disable-next-line no-await-in-loop
      const outcomes = await Promise.allSettled([
        bulk(ids),
        bulk(ids.toReversed()),
        ...next.map(w.run),
      ])
      expect(outcomes.filter((o) => o.status === 'rejected')).toEqual([])
      // oxlint-disable-next-line no-await-in-loop
      expect(new Set(await w.status(...ids))).toEqual(new Set(['approved']))
    }
  })

  it.each(Array.from({ length: 8 }, (_, i) => i + 1))(
    'never leaves a build approved without a live decision of a person (sequence %i)',
    async (seed) => {
      const pick = randomFrom(seed)
      const w = await decisionWorld({ autoApproveNoChanges: false })
      let all: string[] = []
      let waiting = new Set<string>()
      let undos: string[] = []
      let did: string[] = []
      // The approval the others take over is worth changing more often than the rest.
      const finishedOne = () => {
        const done = all.filter((b) => !waiting.has(b))
        return pick([pick(done), pick(done), done[0]])
      }
      const steps = {
        push: async () => {
          const kind =
            pick(['pr', 'pr', 'pr', 'queue', 'queue', 'other', 'main', 'main'] as const) ?? 'pr'
          // The commit of an earlier build: a pull request was merged, or CI ran again.
          const like = kind === 'main' ? pick(all) : pick([undefined, pick(all)])
          const id = await w.upload(kind, pick(['a-v1', ...many('a-v2', 6), 'a-v3']) ?? '', {
            b: pick([...many('b-v1', 5), 'b-v2']),
            commit: like && (await getBuild(t.db, like))?.commitSha,
            // Mostly branched off before anything was merged, or there'd soon be no changes left.
            fromFirst: kind !== 'main' && pick([true, true, true, false]),
          })
          all.push(id)
          waiting.add(id)
        },
        finish: async () => {
          const some = [...waiting].slice(0, pick([1, 2]))
          await Promise.all(some.map(w.run))
          for (const id of some) waiting.delete(id)
          return some
        },
        rerun: async () => {
          const id = finishedOne()
          if (!id) return
          await requeueBuild(t.db, id)
          waiting.add(id)
        },
        decide: async () => {
          const id = finishedOne()
          if (!id) return
          const one = pick((await listBuildDiffs(t.db, id)).filter((d) => d.status !== 'unchanged'))
          const { undo } = await reviewSnapshotsUndoable(t.db, {
            ...w.who,
            buildId: id,
            decision: pick(['approved', 'approved', 'approved', 'rejected'] as const) ?? 'approved',
            snapshotNames: one && pick([true, false]) ? [one.name] : 'all',
          })
          if (undo) undos.push(undo.id)
        },
        undo: async () => {
          const id = pick(undos)
          // Already used, or something newer decided the same: refused, which is fine here.
          if (id) await w.undo(id).catch(() => undefined)
        },
      }
      const order = [
        'push',
        'push',
        'finish',
        'finish',
        'finish',
        'rerun',
        'decide',
        'decide',
        'undo',
      ] as const
      const wrong: string[] = []
      // Short stories, each of a new pull request that starts with an approval to take over: after
      // enough rejections nothing is taken over anymore, and more steps would show nothing.
      for (let story = 0; story < 6 && wrong.length === 0; story += 1) {
        w.nextPullRequest()
        // oxlint-disable-next-line no-await-in-loop -- one story after the other
        const first = await w.built('pr', 'a-v2', { fromFirst: true })
        all = [first]
        waiting = new Set()
        // oxlint-disable-next-line no-await-in-loop
        undos = [(await w.decide(first, 'approved')) ?? '']
        did = []
        if (pick([true, false])) {
          // oxlint-disable-next-line no-await-in-loop
          const commit = (await getBuild(t.db, first))?.commitSha
          // oxlint-disable-next-line no-await-in-loop
          all.push(await w.built('main', 'a-v2', { commit, fromFirst: true }))
          did.push('merge')
        }
        for (let i = 0; i < 12 && wrong.length === 0; i += 1) {
          const step = pick(order) ?? 'push'
          did.push(step)
          // oxlint-disable-next-line no-await-in-loop -- a sequence
          const finished = await steps[step]()
          // oxlint-disable-next-line no-await-in-loop
          wrong.push(...(await unsound(all, finished ?? [])))
        }
      }
      expect({ wrong, did: wrong.length > 0 ? did : [] }).toEqual({ wrong: [], did: [] })
    },
  )
})

/** Puts files in storage and the database, one per text, and returns their hashes. */
async function stored(texts: string[]): Promise<string[]> {
  return Promise.all(
    texts.map(async (text) => {
      const bytes = Buffer.from(text)
      const sha = sha256(bytes)
      const key = contentKey(sha)
      await storage.put(key, bytes, { expectedSha256: sha })
      await t.db.insert(files).values({
        sha256: sha,
        storageKey: key,
        kind: 'screenshot',
        status: 'verified',
        verifiedAt: new Date(),
        size: bytes.length,
      })
      return sha
    }),
  )
}

describe('createLoader', () => {
  it('frees a file after its last use and keeps the peak at what is in flight', async () => {
    const shas = await stored(['loader-a', 'loader-b', 'loader-c', 'loader-d'])
    // Four files, each read by two pairs, processed one pair at a time.
    const uses = new Map(shas.map((s) => [s, 2]))
    const get = vi.spyOn(storage, 'get')
    const load = createLoader(t.db, storage, uses)
    for (const sha of shas) {
      for (let pair = 0; pair < 2; pair += 1) {
        // oxlint-disable-next-line no-await-in-loop -- one pair at a time is the point
        await load(sha)
        load.release(sha)
        expect(load.size()).toBe(pair === 0 ? 1 : 0)
      }
    }
    expect(load.size()).toBe(0)
    expect(load.peak()).toBe(1)
    // Shared by the two pairs, so read once per file, not once per use.
    expect(get).toHaveBeenCalledTimes(4)
    get.mockRestore()
  })

  it('never holds more than the pairs in flight need', async () => {
    const shas = await stored(Array.from({ length: 20 }, (_, i) => `many-${i}`))
    const load = createLoader(t.db, storage, new Map(shas.map((s) => [s, 1])))
    // Four pairs at a time, as `concurrency` would run them.
    for (let i = 0; i < shas.length; i += 4) {
      const batch = shas.slice(i, i + 4)
      // oxlint-disable-next-line no-await-in-loop -- a batch finishes before the next starts
      await Promise.all(
        batch.map(async (sha) => {
          await load(sha)
          load.release(sha)
        }),
      )
    }
    expect(load.size()).toBe(0)
    expect(load.peak()).toBeLessThanOrEqual(4)
  })
})
