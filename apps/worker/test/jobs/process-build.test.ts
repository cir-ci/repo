import { setTimeout as sleep } from 'node:timers/promises'

import { buildOutcome } from '@circi/core'
import { getBuild, getFile, listBuildReviews } from '@circi/db/queries'
import {
  addIgnoreRegion,
  createBuild,
  listBuildScreenshots,
  markFileVerified,
  planUploads,
  updateProjectSettings,
} from '@circi/db/repositories'
import { createTestDb, seedProject } from '@circi/db/testing'
import {
  finalizeBuild,
  gateInputs,
  requeueBuild,
  reviewBuild,
  reviewBuildUndoable,
  reviewSnapshots,
  undoAction,
} from '@circi/services'
import { contentKey, FsStorage } from '@circi/storage'
import { pngBytes, sha256, useTempDir } from '@circi/testing'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { processBuild, startWorker } from '#src/index.ts'

let t: createTestDb.Result
const tempDir = useTempDir('circi-worker')
let storage: FsStorage

beforeAll(async () => {
  t = await createTestDb()
  storage = new FsStorage({ path: tempDir.path })
})
afterAll(async () => {
  await t.close()
})

const png = (width: number, height: number, mark?: { x: number; y: number }): Promise<Buffer> =>
  pngBytes({ width, height, ...(mark ? { mark: { ...mark, w: 8, h: 8, color: '#e11d48' } } : {}) })

/** Creates a build the way the API does: plan, store bytes, verify, finalize. */
async function uploadBuild(
  projectId: string,
  build: {
    commitSha: string
    branch: string
    name?: string
    prNumber?: number
    ancestorShas?: string[]
  },
  shots: Record<string, Buffer>,
) {
  const created = await createBuild(t.db, { projectId, ...build })
  const entries = Object.entries(shots)
  const planned = await planUploads(t.db, {
    buildId: created.id,
    kind: 'screenshot',
    files: entries.map(([, b]) => ({
      sha256: sha256(b),
      size: b.length,
      contentType: 'image/png',
    })),
    storageKeyFor: (s) => contentKey(s),
  })
  await Promise.all(
    planned.map(async (p) => {
      const bytes = entries.find(([, b]) => sha256(b) === p.sha256)?.[1]
      if (!bytes) throw new Error('planned file not in the build')
      await storage.put(p.storageKey, bytes, { expectedSha256: p.sha256 })
      await markFileVerified(t.db, p.sha256, { size: bytes.length })
    }),
  )
  const fin = await finalizeBuild(t.db, {
    buildId: created.id,
    screenshots: entries.map(([name, b]) => ({ name, sha256: sha256(b) })),
  })
  expect(fin).toMatchObject({ status: 'ok', complete: true })
  return created
}

async function diffsOf(buildId: string) {
  const rows = await t.db.query.screenshotDiffs.findMany({
    where: (d, { eq }) => eq(d.buildId, buildId),
  })
  return Object.fromEntries(rows.map((r) => [r.name, r]))
}

describe('processBuild', () => {
  it('runs a main → PR → main sequence end to end', async () => {
    const { project, owner } = await seedProject(t.db)
    const home = await png(320, 200)
    const login = await png(320, 200, { x: 20, y: 20 })

    // 1. First build on main: no baseline, everything added. Never auto-approved: someone
    // approves every screenshot once.
    const b1 = await uploadBuild(
      project.id,
      { commitSha: 'aaaa001', branch: 'main' },
      { home, login },
    )
    expect(await processBuild({ db: t.db, storage }, b1.id)).toEqual({
      status: 'complete',
      conclusion: 'changes_detected',
      autoApproved: false,
    })
    expect(await getBuild(t.db, b1.id)).toMatchObject({
      status: 'complete',
      reviewStatus: 'pending',
      baseBuildId: null,
      baselineSource: 'none',
    })
    const d1 = await diffsOf(b1.id)
    expect([d1.home?.status, d1.login?.status]).toEqual(['added', 'added'])
    await reviewBuild(t.db, { buildId: b1.id, userId: owner.id, state: 'approved' })

    // 2. PR forked from main@aaaa001: one change, one new screenshot.
    const loginChanged = await png(320, 200, { x: 200, y: 120 })
    const signup = await png(320, 240)
    const b2 = await uploadBuild(
      project.id,
      { commitSha: 'bbbb001', branch: 'feature', prNumber: 7, ancestorShas: ['aaaa001'] },
      { home, login: loginChanged, signup },
    )
    expect(await processBuild({ db: t.db, storage }, b2.id)).toMatchObject({
      conclusion: 'changes_detected',
      autoApproved: false,
    })
    expect(await getBuild(t.db, b2.id)).toMatchObject({
      baseBuildId: b1.id,
      baselineSource: 'cli',
      reviewStatus: 'pending',
      // The gate's flaky set is recorded when the build finishes with changes (nothing flaky yet).
      flakyDecision: { flakyOnly: false, flaky: [] },
    })
    const d2 = await diffsOf(b2.id)
    expect(d2.home).toMatchObject({ status: 'unchanged', score: 0 })
    expect(d2.signup).toMatchObject({ status: 'added' })
    expect(d2.login).toMatchObject({ status: 'changed', sizeChanged: false, changedPixels: 128 })
    const diffFile = await getFile(t.db, d2.login?.diffFileSha256 ?? '')
    expect(diffFile).toMatchObject({ kind: 'diff', status: 'verified', width: 320, height: 200 })

    // Thumbnails and dimensions were recorded.
    const shots = await listBuildScreenshots(t.db, b2.id)
    expect(shots.every((s) => s.thumbnailSha256)).toBe(true)
    expect(await getFile(t.db, sha256(signup))).toMatchObject({ width: 320, height: 240 })

    // 3. Main again, same screenshots as build 1: no changes, not auto-approved (nothing to approve).
    const b3 = await uploadBuild(
      project.id,
      { commitSha: 'aaaa002', branch: 'main', ancestorShas: ['aaaa001'] },
      { home, login },
    )
    expect(await processBuild({ db: t.db, storage }, b3.id)).toMatchObject({
      conclusion: 'no_changes',
      autoApproved: false,
    })
    expect((await getBuild(t.db, b3.id))?.flakyDecision).toBeNull()
  })

  it('holds the first build of a project with no baseline for review, and blocks the gate', async () => {
    // No neutral state: with nothing to compare against, every screenshot is "added", which is a
    // change a person must look at.
    const { project } = await seedProject(t.db)
    const home = await png(320, 200)
    const first = await uploadBuild(
      project.id,
      { commitSha: 'fff0001', branch: 'feature', prNumber: 1 },
      { home },
    )
    expect(await processBuild({ db: t.db, storage }, first.id)).toEqual({
      status: 'complete',
      conclusion: 'changes_detected',
      autoApproved: false,
    })
    const build = await getBuild(t.db, first.id)
    expect(build).toMatchObject({ reviewStatus: 'pending', baseBuildId: null })
    expect((await diffsOf(first.id)).home?.status).toBe('added')
    expect(buildOutcome({ ...build!, ...(await gateInputs(t.db, build!)) })).toMatchObject({
      state: 'fail',
      summary: 'Visual changes need review',
    })
  })

  it('holds the first default-branch build for review even with auto-approval on', async () => {
    const { project } = await seedProject(t.db)
    expect(project.autoApproveDefaultBranch).toBe(true)
    const first = await uploadBuild(
      project.id,
      { commitSha: 'fff0002', branch: 'main' },
      { home: await png(320, 200) },
    )
    expect(await processBuild({ db: t.db, storage }, first.id)).toEqual({
      status: 'complete',
      conclusion: 'changes_detected',
      autoApproved: false,
    })
    const build = await getBuild(t.db, first.id)
    expect(build).toMatchObject({ reviewStatus: 'pending', baseBuildId: null })
    expect(await listBuildReviews(t.db, first.id)).toEqual([])
    expect(buildOutcome({ ...build!, ...(await gateInputs(t.db, build!)) })).toMatchObject({
      state: 'fail',
    })
  })

  it('has no baseline after a pending first build until someone approves it', async () => {
    const { project, owner } = await seedProject(t.db)
    const home = await png(320, 200)
    const first = await uploadBuild(project.id, { commitSha: 'fff0003', branch: 'main' }, { home })
    await processBuild({ db: t.db, storage }, first.id)

    // Still unapproved: the next build finds no baseline and is held as well.
    const second = await uploadBuild(
      project.id,
      { commitSha: 'fff0004', branch: 'main', ancestorShas: ['fff0003'] },
      { home },
    )
    expect(await processBuild({ db: t.db, storage }, second.id)).toMatchObject({
      conclusion: 'changes_detected',
      autoApproved: false,
    })
    expect(await getBuild(t.db, second.id)).toMatchObject({
      baseBuildId: null,
      reviewStatus: 'pending',
    })

    await reviewBuild(t.db, { buildId: first.id, userId: owner.id, state: 'approved' })
    const third = await uploadBuild(
      project.id,
      { commitSha: 'fff0005', branch: 'main', ancestorShas: ['fff0003'] },
      { home },
    )
    expect(await processBuild({ db: t.db, storage }, third.id)).toMatchObject({
      conclusion: 'no_changes',
    })
    expect(await getBuild(t.db, third.id)).toMatchObject({ baseBuildId: first.id })
  })

  it('auto-approves a default-branch build once an approved baseline exists', async () => {
    const { project, owner } = await seedProject(t.db)
    const first = await uploadBuild(
      project.id,
      { commitSha: 'fff0006', branch: 'main' },
      { home: await png(320, 200) },
    )
    await processBuild({ db: t.db, storage }, first.id)
    await reviewBuild(t.db, { buildId: first.id, userId: owner.id, state: 'approved' })

    const second = await uploadBuild(
      project.id,
      { commitSha: 'fff0007', branch: 'main', ancestorShas: ['fff0006'] },
      { home: await png(320, 200, { x: 30, y: 30 }) },
    )
    expect(await processBuild({ db: t.db, storage }, second.id)).toEqual({
      status: 'complete',
      conclusion: 'changes_detected',
      autoApproved: true,
    })
    expect(await getBuild(t.db, second.id)).toMatchObject({
      baseBuildId: first.id,
      reviewStatus: 'approved',
    })
    expect(await listBuildReviews(t.db, second.id)).toMatchObject([
      { state: 'approved', source: 'auto' },
    ])
  })

  it('compares a snapshot with its approved version in a default-branch build still waiting on review', async () => {
    const { project, owner } = await seedProject(t.db)
    await updateProjectSettings(t.db, project.id, { autoApproveDefaultBranch: false })
    const plain = await png(320, 200)
    const marked = await png(320, 200, { x: 30, y: 30 })
    const other = await png(320, 200, { x: 90, y: 90 })
    const first = await uploadBuild(
      project.id,
      { commitSha: 'fff0b01', branch: 'main' },
      { home: plain, about: plain },
    )
    await processBuild({ db: t.db, storage }, first.id)
    await reviewBuild(t.db, { buildId: first.id, userId: owner.id, state: 'approved' })

    const second = await uploadBuild(
      project.id,
      { commitSha: 'fff0b02', branch: 'main', ancestorShas: ['fff0b01'] },
      { home: marked, about: other },
    )
    await processBuild({ db: t.db, storage }, second.id)
    await reviewSnapshots(t.db, {
      buildId: second.id,
      userId: owner.id,
      decision: 'approved',
      snapshotNames: ['home'],
    })
    expect(await getBuild(t.db, second.id)).toMatchObject({ reviewStatus: 'pending' })

    const third = await uploadBuild(
      project.id,
      { commitSha: 'fff0b03', branch: 'main', ancestorShas: ['fff0b02', 'fff0b01'] },
      { home: marked, about: other },
    )
    await processBuild({ db: t.db, storage }, third.id)
    expect(await getBuild(t.db, third.id)).toMatchObject({ baseBuildId: first.id })
    const diffs = await diffsOf(third.id)
    // home was approved on its own in the pending second build; about still compares with the first.
    expect(diffs['home']?.status).toBe('unchanged')
    expect(diffs['about']?.status).toBe('changed')
  })

  it('holds a default-branch build with a baseline when auto-approval is off', async () => {
    const { project, owner } = await seedProject(t.db)
    await updateProjectSettings(t.db, project.id, { autoApproveDefaultBranch: false })
    const first = await uploadBuild(
      project.id,
      { commitSha: 'fff0008', branch: 'main' },
      { home: await png(320, 200) },
    )
    expect(await processBuild({ db: t.db, storage }, first.id)).toMatchObject({
      autoApproved: false,
    })
    await reviewBuild(t.db, { buildId: first.id, userId: owner.id, state: 'approved' })
    const second = await uploadBuild(
      project.id,
      { commitSha: 'fff0009', branch: 'main', ancestorShas: ['fff0008'] },
      { home: await png(320, 200, { x: 30, y: 30 }) },
    )
    expect(await processBuild({ db: t.db, storage }, second.id)).toMatchObject({
      conclusion: 'changes_detected',
      autoApproved: false,
    })
    expect(await getBuild(t.db, second.id)).toMatchObject({ reviewStatus: 'pending' })
  })

  it('reports a removed screenshot and a 1px size change as changes', async () => {
    const { project, owner } = await seedProject(t.db)
    const b1 = await uploadBuild(
      project.id,
      { commitSha: 'cccc001', branch: 'main' },
      { a: await png(100, 400), gone: await png(100, 100) },
    )
    await processBuild({ db: t.db, storage }, b1.id)
    await reviewBuild(t.db, { buildId: b1.id, userId: owner.id, state: 'approved' })
    const b2 = await uploadBuild(
      project.id,
      { commitSha: 'cccc002', branch: 'main', ancestorShas: ['cccc001'] },
      { a: await png(100, 401) },
    )
    await processBuild({ db: t.db, storage }, b2.id)
    const d = await diffsOf(b2.id)
    expect(d.gone).toMatchObject({ status: 'removed', headScreenshotId: null })
    expect(d.a).toMatchObject({ status: 'changed', sizeChanged: true })
  })

  it('marks screenshots that are not PNGs as failed instead of crashing', async () => {
    const { project } = await seedProject(t.db)
    const notPng = Buffer.from('definitely not a png')
    const b = await uploadBuild(
      project.id,
      { commitSha: 'dddd001', branch: 'main' },
      { broken: notPng },
    )
    expect(await processBuild({ db: t.db, storage }, b.id)).toMatchObject({
      conclusion: 'changes_detected',
    })
    const d = await diffsOf(b.id)
    expect(d.broken).toMatchObject({
      status: 'failed',
      errorMessage: "Couldn't read this image: not a PNG",
    })
  })

  it('fails only the unreadable screenshot, with a plain reason, and processes the rest', async () => {
    const { project } = await seedProject(t.db)
    const good = await png(60, 40)
    const jpeg = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#fff' } })
      .jpeg()
      .toBuffer()
    const truncated = (await png(80, 80, { x: 4, y: 4 })).subarray(0, 90)
    const b = await uploadBuild(
      project.id,
      { commitSha: 'dddd002', branch: 'main' },
      { good, jpeg, truncated, text: Buffer.from('nope') },
    )
    await processBuild({ db: t.db, storage }, b.id)
    const d = await diffsOf(b.id)
    expect(d.good).toMatchObject({ status: 'added', errorMessage: null })
    expect(d.jpeg).toMatchObject({
      status: 'failed',
      errorMessage: "Couldn't read this image: not a PNG (it's a JPEG file)",
    })
    expect(d.text).toMatchObject({ status: 'failed' })
    expect(d.truncated).toMatchObject({
      status: 'failed',
      errorMessage: expect.stringMatching(/^Couldn't read this image: the file is corrupt/),
    })
    expect(await getBuild(t.db, b.id)).toMatchObject({ status: 'complete' })
  })

  it('does not offer an unreadable screenshot for approval, and the build cannot pass', async () => {
    const { project, owner } = await seedProject(t.db)
    const good = await png(60, 40)
    const b = await uploadBuild(
      project.id,
      { commitSha: 'dddd003', branch: 'main' },
      { good, broken: Buffer.from('nope') },
    )
    await processBuild({ db: t.db, storage }, b.id)
    // Approve all: only the readable screenshot is decided.
    const approved = await reviewSnapshots(t.db, {
      buildId: b.id,
      userId: owner.id,
      snapshotNames: 'undecided',
      decision: 'approved',
    })
    expect(approved.reviewStatus).toBe('approved')
    // Deciding on the unreadable one by name is refused.
    await expect(
      reviewSnapshots(t.db, {
        buildId: b.id,
        userId: owner.id,
        snapshotNames: ['broken'],
        decision: 'approved',
      }),
    ).rejects.toThrow(/broken/)
    // Approved, yet the gate holds: an unreadable screenshot is an input problem.
    const build = await getBuild(t.db, b.id)
    if (!build) throw new Error('build missing')
    const outcome = buildOutcome({ ...build, ...(await gateInputs(t.db, build)) })
    expect(outcome).toEqual({ state: 'fail', summary: "1 screenshot couldn't be read" })
  })

  it('skips builds that are not waiting to be processed', async () => {
    const { project } = await seedProject(t.db)
    const b = await uploadBuild(
      project.id,
      { commitSha: 'eeee001', branch: 'main' },
      { x: await png(10, 10) },
    )
    await processBuild({ db: t.db, storage }, b.id)
    expect(await processBuild({ db: t.db, storage }, b.id)).toEqual({
      status: 'skipped',
      reason: 'build is complete',
    })
  })
})

function pr(
  extra: { name?: string; commitSha?: string; branch?: string; ancestorShas?: string[] } = {},
) {
  return {
    commitSha: 'bbbb001',
    branch: 'feature',
    prNumber: 4,
    ancestorShas: ['aaaa001'],
    ...extra,
  }
}

/** A project on main with a baseline, and a PR whose screenshot changed. */
async function prSetup() {
  const { project, owner } = await seedProject(t.db)
  const home = await png(200, 100)
  const base = await uploadBuild(project.id, { commitSha: 'aaaa001', branch: 'main' }, { home })
  await processBuild({ db: t.db, storage }, base.id)
  const changed = await png(200, 100, { x: 50, y: 50 })
  return { project, owner, home, changed }
}

describe('ignored regions', () => {
  it('leaves a changing clock out of the comparison, but not the rest of the page', async () => {
    const { project, owner } = await seedProject(t.db)
    const before = await png(320, 200, { x: 20, y: 20 })
    const clockMoved = await png(320, 200, { x: 24, y: 24 }) // the "clock" differs
    const base = await uploadBuild(
      project.id,
      { commitSha: 'bbbb001', branch: 'main' },
      { home: before },
    )
    await processBuild({ db: t.db, storage }, base.id)
    await reviewBuild(t.db, { buildId: base.id, userId: owner.id, state: 'approved' })

    // Without a rule, the changed clock is a change.
    const plain = await uploadBuild(
      project.id,
      { commitSha: 'bbbb002', branch: 'main', ancestorShas: ['bbbb001'] },
      { home: clockMoved },
    )
    await processBuild({ db: t.db, storage }, plain.id)
    expect((await diffsOf(plain.id)).home?.status).toBe('changed')

    // With a rule covering the clock, the same difference no longer counts.
    await addIgnoreRegion(t.db, project.id, { name: 'home', x: 10, y: 10, width: 40, height: 40 })
    const masked = await uploadBuild(
      project.id,
      { commitSha: 'bbbb003', branch: 'main', ancestorShas: ['bbbb001'] },
      { home: clockMoved },
    )
    expect((await processBuild({ db: t.db, storage }, masked.id)).status).toBe('complete')
    expect((await diffsOf(masked.id)).home).toMatchObject({
      status: 'unchanged',
      // The 8 x 8 dot moved 4 pixels diagonally: 2 x 64 - 2 x 16 pixels differ.
      ignoredChangedPixels: 96,
      ignoredRegions: ['home'],
    })
    // Without a rule nothing is recorded as hidden.
    expect((await diffsOf(plain.id)).home).toMatchObject({
      ignoredChangedPixels: 0,
      ignoredRegions: [],
    })

    // A rule for another screenshot name changes nothing here.
    await addIgnoreRegion(t.db, project.id, { name: 'login', x: 0, y: 0, width: 320, height: 200 })
    const stillMasked = await uploadBuild(
      project.id,
      { commitSha: 'bbbb004', branch: 'main', ancestorShas: ['bbbb001'] },
      { home: await png(320, 200, { x: 200, y: 150 }) },
    )
    await processBuild({ db: t.db, storage }, stillMasked.id)
    expect((await diffsOf(stillMasked.id)).home?.status).toBe('changed')
  })
})

describe('re-runs of an approved commit', () => {
  it('approves a re-run with the same screenshots, and says why', async () => {
    const { project, owner, changed } = await prSetup()
    const first = await uploadBuild(project.id, pr(), { home: changed })
    expect(await processBuild({ db: t.db, storage }, first.id)).toMatchObject({
      conclusion: 'changes_detected',
      autoApproved: false,
    })
    // Nothing is approved yet, so an identical re-run still needs a decision.
    const early = await uploadBuild(project.id, pr(), { home: changed })
    expect(await processBuild({ db: t.db, storage }, early.id)).toMatchObject({
      autoApproved: false,
    })

    await reviewBuild(t.db, { buildId: first.id, userId: owner.id, state: 'approved' })
    const rerun = await uploadBuild(project.id, pr(), { home: changed })
    expect(await processBuild({ db: t.db, storage }, rerun.id)).toMatchObject({
      conclusion: 'changes_detected',
      autoApproved: true,
    })
    expect((await getBuild(t.db, rerun.id))?.reviewStatus).toBe('approved')
    expect(await listBuildReviews(t.db, rerun.id)).toMatchObject([
      { state: 'approved', source: 'rerun', userName: null },
    ])
  })

  it('does not approve a re-run that differs in any screenshot', async () => {
    const { project, owner, changed, home } = await prSetup()
    const first = await uploadBuild(project.id, pr(), { home: changed })
    await processBuild({ db: t.db, storage }, first.id)
    await reviewBuild(t.db, { buildId: first.id, userId: owner.id, state: 'approved' })

    const different = await png(200, 100, { x: 120, y: 10 })
    const another = await uploadBuild(project.id, pr(), { home: different })
    expect(await processBuild({ db: t.db, storage }, another.id)).toMatchObject({
      autoApproved: false,
    })
    const extra = await uploadBuild(project.id, pr(), { home: changed, about: home })
    expect(await processBuild({ db: t.db, storage }, extra.id)).toMatchObject({
      autoApproved: false,
    })
  })

  it('does not carry approval to another pull request, another build name, or past a rejection', async () => {
    const { project, owner, changed } = await prSetup()
    const first = await uploadBuild(project.id, pr(), { home: changed })
    await processBuild({ db: t.db, storage }, first.id)
    await reviewBuild(t.db, { buildId: first.id, userId: owner.id, state: 'approved' })

    const otherPr = await uploadBuild(
      project.id,
      { ...pr(), commitSha: 'cccc001', prNumber: 5 },
      { home: changed },
    )
    expect(await processBuild({ db: t.db, storage }, otherPr.id)).toMatchObject({
      autoApproved: false,
    })
    const otherName = await uploadBuild(project.id, pr({ name: 'mobile' }), { home: changed })
    expect(await processBuild({ db: t.db, storage }, otherName.id)).toMatchObject({
      autoApproved: false,
    })

    await reviewBuild(t.db, { buildId: first.id, userId: owner.id, state: 'rejected' })
    const afterRejection = await uploadBuild(project.id, pr(), { home: changed })
    expect(await processBuild({ db: t.db, storage }, afterRejection.id)).toMatchObject({
      autoApproved: false,
    })
  })
})

/** A build of GitHub's merge queue for that pull request: its number, the queue's own commit. */
const queue = (commitSha: string) =>
  pr({ commitSha, branch: `gh-readonly-queue/main/pr-4-${'a'.repeat(40)}` })

async function decidedPr(state: 'approved' | 'rejected') {
  const setup = await prSetup()
  const first = await uploadBuild(setup.project.id, pr(), { home: setup.changed })
  await processBuild({ db: t.db, storage }, first.id)
  await reviewBuild(t.db, { buildId: first.id, userId: setup.owner.id, state })
  const run = async (build: ReturnType<typeof pr>, shots: Record<string, Buffer>) => {
    const created = await uploadBuild(setup.project.id, build, shots)
    await processBuild({ db: t.db, storage }, created.id)
    return { id: created.id, status: (await getBuild(t.db, created.id))?.reviewStatus }
  }
  return { ...setup, first, run }
}

describe("a merge queue's build of a decided pull request", () => {
  it('is approved when its screenshots are the approved ones, each time it is queued', async () => {
    const { run, changed } = await decidedPr('approved')
    expect(await run(queue('dddd001'), { home: changed })).toMatchObject({ status: 'approved' })
    expect(await run(queue('dddd002'), { home: changed })).toMatchObject({ status: 'approved' })
  })

  it('needs a decision when any screenshot differs', async () => {
    const { run, changed, home } = await decidedPr('approved')
    expect(await run(queue('dddd001'), { home: changed, about: home })).toMatchObject({
      status: 'pending',
    })
  })

  it('stays rejected when the pull request was rejected', async () => {
    const { run, changed } = await decidedPr('rejected')
    expect(await run(queue('dddd001'), { home: changed })).toMatchObject({ status: 'rejected' })
  })

  it('takes nothing from an approval the pull request has moved on from', async () => {
    const { run, changed, owner } = await decidedPr('approved')
    const other = await png(200, 100, { x: 120, y: 10 })
    const newer = await run(pr({ commitSha: 'bbbb002' }), { home: other })
    expect(newer.status).toBe('pending')
    expect(await run(queue('dddd001'), { home: changed })).toMatchObject({ status: 'pending' })
    await reviewBuild(t.db, { buildId: newer.id, userId: owner.id, state: 'rejected' })
    expect(await run(queue('dddd002'), { home: changed })).toMatchObject({ status: 'pending' })
  })

  it('needs a decision when a screenshot is changed that was not part of the approval', async () => {
    const { project, owner, changed, home } = await prSetup()
    const base = await uploadBuild(
      project.id,
      { commitSha: 'aaaa002', branch: 'main', ancestorShas: ['aaaa001'] },
      { home, about: home },
    )
    await processBuild({ db: t.db, storage }, base.id)
    await reviewBuild(t.db, { buildId: base.id, userId: owner.id, state: 'approved' })
    const shots = { home: changed, about: home }
    const first = await uploadBuild(project.id, pr({ ancestorShas: ['aaaa002'] }), shots)
    await processBuild({ db: t.db, storage }, first.id)
    await reviewBuild(t.db, { buildId: first.id, userId: owner.id, state: 'approved' })

    // Meanwhile main got a new "about"; the queue's build would undo it without anyone having seen that.
    const moved = await uploadBuild(
      project.id,
      { commitSha: 'aaaa003', branch: 'main', ancestorShas: ['aaaa002'] },
      { home, about: await png(200, 100, { x: 9, y: 9 }) },
    )
    await processBuild({ db: t.db, storage }, moved.id)
    await reviewBuild(t.db, { buildId: moved.id, userId: owner.id, state: 'approved' })
    const queued = await uploadBuild(
      project.id,
      { ...queue('dddd001'), ancestorShas: ['aaaa003'] },
      shots,
    )
    await processBuild({ db: t.db, storage }, queued.id)
    expect((await diffsOf(queued.id)).about?.status).toBe('changed')
    expect((await getBuild(t.db, queued.id))?.reviewStatus).toBe('pending')
  })
})

const statusOf = async (id: string) => (await getBuild(t.db, id))?.reviewStatus
const compare = async (id: string) => processBuild({ db: t.db, storage }, id)

/** main has `home`; the pull request's changed `home` was approved. */
async function approvedPr() {
  const setup = await prSetup()
  const upload = async (build: Parameters<typeof uploadBuild>[1], home: Buffer) => {
    const created = await uploadBuild(setup.project.id, build, { home })
    await compare(created.id)
    return created.id
  }
  const decide = async (buildId: string, state: 'approved' | 'rejected') =>
    reviewBuild(t.db, { buildId, userId: setup.owner.id, state })
  const [main] = await t.db.query.builds.findMany({
    where: (b, { eq: is }) => is(b.projectId, setup.project.id),
  })
  await decide(main?.id ?? '', 'approved')
  const first = await upload(pr(), setup.changed)
  await decide(first, 'approved')
  return { ...setup, upload, decide, first }
}

describe('what a decision never carries over to', () => {
  it.each([
    ['a new commit of the pull request', 'bbbb002'],
    ['the same commit', 'bbbb001'],
  ])('a screenshot whose baseline changed since, on %s', async (_, commitSha) => {
    const { upload, decide, changed } = await approvedPr()
    const moved = await upload(
      { commitSha: 'aaaa002', branch: 'main', ancestorShas: ['aaaa001'] },
      await png(200, 100, { x: 150, y: 20 }),
    )
    await decide(moved, 'approved')
    const rebased = await upload(pr({ commitSha, ancestorShas: ['aaaa002', 'aaaa001'] }), changed)
    expect(await statusOf(rebased)).toBe('pending')
  })

  it('a build someone rejected, when it is run again', async () => {
    const { upload, decide, changed } = await approvedPr()
    const second = await upload(pr({ commitSha: 'bbbb002' }), changed)
    expect(await statusOf(second)).toBe('approved')
    await decide(second, 'rejected')
    await requeueBuild(t.db, second)
    // A push that arrives while the rejected one is being compared again doesn't get past it either.
    const third = await upload(pr({ commitSha: 'bbbb003' }), changed)
    expect(await statusOf(third)).toBe('pending')
    await compare(second)
    expect(await statusOf(second)).toBe('pending')
  })

  it('a build that ignore regions compared differently', async () => {
    const { project, upload, changed } = await approvedPr()
    await addIgnoreRegion(t.db, project.id, { name: 'home', x: 50, y: 50, width: 4, height: 8 })
    const next = await upload(pr({ commitSha: 'bbbb002' }), changed)
    expect(await statusOf(next)).toBe('pending')
  })

  it('anything, once the decision is changed: every build that took it over waits again', async () => {
    const { upload, decide, first, changed } = await approvedPr()
    const second = await upload(pr({ commitSha: 'bbbb002' }), changed)
    const third = await upload(pr({ commitSha: 'bbbb003' }), changed)
    expect([await statusOf(second), await statusOf(third)]).toEqual(['approved', 'approved'])
    await decide(first, 'rejected')
    expect([await statusOf(second), await statusOf(third)]).toEqual(['pending', 'pending'])
  })

  it('anything, once the decision is undone, now or for later builds', async () => {
    const { project, owner, upload, changed } = await prSetup().then(async (setup) => ({
      ...setup,
      upload: async (commitSha: string) => {
        const created = await uploadBuild(setup.project.id, pr({ commitSha }), {
          home: setup.changed,
        })
        await compare(created.id)
        return created.id
      },
    }))
    expect(changed).toBeDefined()
    const first = await upload('bbbb001')
    const { undo } = await reviewBuildUndoable(t.db, {
      buildId: first,
      userId: owner.id,
      projectId: project.id,
      state: 'approved',
    })
    const second = await upload('bbbb002')
    expect(await statusOf(second)).toBe('approved')
    await undoAction(t.db, { id: undo?.id ?? '', userId: owner.id, projectId: project.id })
    expect(await statusOf(second)).toBe('pending')
    expect(await statusOf(await upload('bbbb003'))).toBe('pending')
  })

  it('comes back with an undo on the later build, when the decision was changed meanwhile', async () => {
    const { project, owner, upload, decide, first, changed } = await approvedPr()
    const second = await upload(pr({ commitSha: 'bbbb002' }), changed)
    const { undo } = await reviewBuildUndoable(t.db, {
      buildId: second,
      userId: owner.id,
      projectId: project.id,
      state: 'rejected',
    })
    await decide(first, 'rejected')
    await undoAction(t.db, { id: undo?.id ?? '', userId: owner.id, projectId: project.id })
    expect(await statusOf(second)).toBe('pending')
  })

  it('a decision that is being changed while the later build finishes', async () => {
    const { project, owner, first, changed } = await approvedPr()
    const second = await uploadBuild(project.id, pr({ commitSha: 'bbbb002' }), { home: changed })
    let finishing: Promise<unknown> = Promise.resolve()
    await t.db.transaction(async (tx) => {
      await reviewBuild(tx, { buildId: first, userId: owner.id, state: 'rejected' })
      finishing = compare(second.id)
      await sleep(500)
    })
    await finishing
    expect(await statusOf(second.id)).toBe('rejected')
  })

  it('leaves what someone decided on the later build itself', async () => {
    const { upload, decide, first, changed } = await approvedPr()
    const second = await upload(pr({ commitSha: 'bbbb002' }), changed)
    await decide(second, 'rejected')
    await decide(second, 'approved')
    await decide(first, 'rejected')
    expect(await statusOf(second)).toBe('approved')
  })
})

describe('a merge queue that should not wait', () => {
  it('takes over the approval of a build with no changes, where those need one', async () => {
    const { project, owner, home } = await prSetup()
    await updateProjectSettings(t.db, project.id, { autoApproveNoChanges: false })
    const base = await t.db.query.builds.findFirst({
      where: (b, { eq: is }) => is(b.projectId, project.id),
    })
    await reviewBuild(t.db, { buildId: base?.id ?? '', userId: owner.id, state: 'approved' })
    const first = await uploadBuild(project.id, pr(), { home })
    await processBuild({ db: t.db, storage }, first.id)
    const early = await uploadBuild(project.id, queue('eeee000'), { home })
    await processBuild({ db: t.db, storage }, early.id)
    expect(await getBuild(t.db, early.id)).toMatchObject({
      conclusion: 'no_changes',
      reviewStatus: 'pending',
    })
    await reviewBuild(t.db, { buildId: first.id, userId: owner.id, state: 'approved' })
    const queued = await uploadBuild(project.id, queue('eeee001'), { home })
    await processBuild({ db: t.db, storage }, queued.id)
    expect((await getBuild(t.db, queued.id))?.reviewStatus).toBe('approved')
    await reviewBuild(t.db, { buildId: first.id, userId: owner.id, state: 'rejected' })
    expect((await getBuild(t.db, queued.id))?.reviewStatus).toBe('pending')
  })

  it("is not held up by an earlier queue build with another pull request's changes", async () => {
    const { run, changed } = await decidedPr('approved')
    const other = await png(200, 100, { x: 120, y: 10 })
    expect(await run(queue('eeee001'), { home: other })).toMatchObject({ status: 'pending' })
    expect(await run(queue('eeee002'), { home: changed })).toMatchObject({ status: 'approved' })
  })
})

const outcomeOf = async (id: string) => {
  const build = await getBuild(t.db, id)
  return buildOutcome({ ...build!, ...(await gateInputs(t.db, build!)) })
}

describe('re-runs of a rejected commit', () => {
  it('stays rejected: the re-run carries the rejection and the merge stays blocked', async () => {
    const { project, owner, changed } = await prSetup()
    const first = await uploadBuild(project.id, pr(), { home: changed })
    await processBuild({ db: t.db, storage }, first.id)
    await reviewBuild(t.db, {
      buildId: first.id,
      userId: owner.id,
      state: 'rejected',
      reason: 'the header moved',
    })

    const rerun = await uploadBuild(project.id, pr(), { home: changed })
    expect(await processBuild({ db: t.db, storage }, rerun.id)).toMatchObject({
      conclusion: 'changes_detected',
      autoApproved: false,
    })
    expect(await getBuild(t.db, rerun.id)).toMatchObject({
      status: 'complete',
      reviewStatus: 'rejected',
    })
    expect(await listBuildReviews(t.db, rerun.id)).toMatchObject([
      { state: 'rejected', source: 'rerun', userName: null, reason: 'the header moved' },
    ])
    expect(await outcomeOf(rerun.id)).toMatchObject({ state: 'fail', summary: 'Changes rejected' })

    // Another re-run of the re-run is still rejected.
    const again = await uploadBuild(project.id, pr(), { home: changed })
    await processBuild({ db: t.db, storage }, again.id)
    expect(await getBuild(t.db, again.id)).toMatchObject({ reviewStatus: 'rejected' })
  })

  it('carries each snapshot decision, as an approval does', async () => {
    const { project, owner, home, changed } = await prSetup()
    const other = await png(200, 100, { x: 90, y: 10 })
    const first = await uploadBuild(project.id, pr(), { home: changed, about: other })
    await processBuild({ db: t.db, storage }, first.id)
    await reviewSnapshots(t.db, {
      buildId: first.id,
      userId: owner.id,
      decision: 'approved',
      snapshotNames: ['about'],
    })
    await reviewSnapshots(t.db, {
      buildId: first.id,
      userId: owner.id,
      decision: 'rejected',
      snapshotNames: ['home'],
      reason: 'nope',
    })
    expect(await getBuild(t.db, first.id)).toMatchObject({ reviewStatus: 'rejected' })

    const rerun = await uploadBuild(project.id, pr(), { home: changed, about: other })
    await processBuild({ db: t.db, storage }, rerun.id)
    expect(await getBuild(t.db, rerun.id)).toMatchObject({ reviewStatus: 'rejected' })
    const decisions = await t.db.query.snapshotReviews.findMany({
      where: (r, { and, eq, isNull }) => and(eq(r.buildId, rerun.id), isNull(r.supersededAt)),
    })
    expect(
      decisions
        .map((d) => [d.snapshotName, d.decision, d.source, d.userId, d.reason])
        .toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ['about', 'approved', 'rerun', null, null],
      ['home', 'rejected', 'rerun', null, 'nope'],
    ])
    expect(home).toBeDefined()
  })

  it('is decided again by approving, and by changing an image', async () => {
    const { project, owner, changed } = await prSetup()
    const first = await uploadBuild(project.id, pr(), { home: changed })
    await processBuild({ db: t.db, storage }, first.id)
    await reviewBuild(t.db, { buildId: first.id, userId: owner.id, state: 'rejected' })

    const different = await png(200, 100, { x: 120, y: 10 })
    const edited = await uploadBuild(project.id, pr(), { home: different })
    await processBuild({ db: t.db, storage }, edited.id)
    expect(await getBuild(t.db, edited.id)).toMatchObject({ reviewStatus: 'pending' })

    // Someone approves the rejected build: the next re-run is approved.
    await reviewBuild(t.db, { buildId: first.id, userId: owner.id, state: 'approved' })
    const rerun = await uploadBuild(project.id, pr(), { home: changed })
    expect(await processBuild({ db: t.db, storage }, rerun.id)).toMatchObject({
      autoApproved: true,
    })
    expect(await getBuild(t.db, rerun.id)).toMatchObject({ reviewStatus: 'approved' })
  })
})

describe('startWorker', () => {
  it('picks up the job finalize enqueued and completes the build', async () => {
    const { project } = await seedProject(t.db)
    const b = await uploadBuild(
      project.id,
      { commitSha: 'ffff001', branch: 'main' },
      { x: await png(10, 10) },
    )
    const silent = { info() {}, warn() {}, error() {} }
    const worker = await startWorker({ db: t.db, storage, logger: silent, pollIntervalMs: 20 })
    try {
      await expect
        .poll(async () => (await getBuild(t.db, b.id))?.status, { timeout: 5_000, interval: 25 })
        .toBe('complete')
    } finally {
      await worker.stop()
    }
  })
})
