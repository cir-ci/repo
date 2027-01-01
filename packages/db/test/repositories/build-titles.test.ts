import { createTestDb } from '@circi/db/testing'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'

let t: createTestDb.Result
beforeAll(async () => {
  t = await createTestDb()
})
afterAll(async () => {
  await t.close()
})

it("finds a pull request's builds by an index, not by reading the project's", async () => {
  const plan = await t.db.transaction(async (tx) => {
    await tx.execute(sql`set local enable_seqscan = off`)
    const result: unknown = await tx.execute(
      sql`explain select 1 from builds where project_id = gen_random_uuid() and pr_number = 7`,
    )
    return JSON.stringify(result)
  })
  expect(plan).toContain('builds_project_pr_idx')
})
