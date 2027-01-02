import { createTestDb, seedBuild, seedProject } from '@circi/db/testing'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'

import { getBuildDetail } from '#src/queries/index.ts'
import { projects } from '#src/schema/index.ts'

let t: createTestDb.Result
beforeAll(async () => {
  t = await createTestDb()
})
afterAll(async () => {
  await t.close()
})

const done = { status: 'complete', finalizedAt: new Date() } as const

async function seeded() {
  const { project } = await seedProject(t.db)
  const add = (input: seedBuild.Input) => seedBuild(t.db, project.id, { ...done, ...input })
  const replacedBy = async (number: number) =>
    (await getBuildDetail(t.db, project.id, number))?.replacedBy?.number ?? null
  return { project, add, replacedBy }
}

it('names no build without screenshots to look at', async () => {
  const { add, replacedBy } = await seeded()
  const first = await add({ branch: 'fix' })
  const second = await add({ branch: 'fix' })
  await add({ branch: 'fix', status: 'error' })
  await add({ branch: 'fix', status: 'expired' })
  await add({ branch: 'fix', status: 'processing' })
  expect(await replacedBy(first.number)).toBe(second.number)
  expect(await replacedBy(second.number)).toBeNull()
})

it('names none of a pull request for a build without one, nor the other way round', async () => {
  const { add, replacedBy } = await seeded()
  const push = await add({ branch: 'fix' })
  const pull = await add({ branch: 'fix', prNumber: 12 })
  expect(await replacedBy(push.number)).toBeNull()
  await add({ branch: 'fix' })
  expect(await replacedBy(pull.number)).toBeNull()
})

it('names the newest finished build of the same branch', async () => {
  const { add, replacedBy } = await seeded()
  const first = await add({ branch: 'fix' })
  expect(await replacedBy(first.number)).toBeNull()
  const second = await add({ branch: 'fix', prNumber: 12 })
  await add({ branch: 'other' })
  const third = await add({ branch: 'fix', prNumber: 12 })
  // Still uploading, for other screenshots, or from a fork's branch of the same name.
  await add({ branch: 'fix', prNumber: 12, status: 'uploading', finalizedAt: null })
  await add({ branch: 'fix', prNumber: 12, name: 'storybook' })
  await add({ branch: 'fix', prNumber: 99 })
  expect(await replacedBy(second.number)).toBe(third.number)
  expect(await replacedBy(third.number)).toBeNull()
})

it('says nothing on the default branch, without a branch, or when older reviews stay open', async () => {
  const { project, add, replacedBy } = await seeded()
  const main = await add({ branch: project.defaultBranch })
  await add({ branch: project.defaultBranch })
  const none = await add({ branch: null })
  await add({ branch: null })
  const fix = await add({ branch: 'fix' })
  const newer = await add({ branch: 'fix' })
  expect(await replacedBy(main.number)).toBeNull()
  expect(await replacedBy(none.number)).toBeNull()
  expect(await replacedBy(fix.number)).toBe(newer.number)
  await t.db
    .update(projects)
    .set({ closeReviewsOnNewerBuild: false })
    .where(eq(projects.id, project.id))
  expect(await replacedBy(fix.number)).toBeNull()
})
