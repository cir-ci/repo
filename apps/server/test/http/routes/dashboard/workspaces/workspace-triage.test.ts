import { createProjectWithToken, createUser } from '@circi/auth'
import { refreshTriageProblems } from '@circi/db/repositories'
import { projectMembers } from '@circi/db/schema'
import { seedBuild } from '@circi/db/testing'
import { and, eq } from 'drizzle-orm'
import { afterAll, describe, expect, it } from 'vitest'

import { sender } from '#test/support/client.ts'
import { startDashboard } from '#test/support/dashboard-fixture.ts'
import { addMember, signIn } from '#test/support/helpers.ts'

const fx = await startDashboard()
const { app, auth, db, acme, rival, acmeCookie, rivalCookie, get } = fx
afterAll(() => fx.close())

// A second project that Ada, a member of `web`, doesn't belong to.
const secret = (
  await createProjectWithToken(auth, db, { workspaceSlug: acme.workspaceSlug, name: 'secret' })
).project
const ada = await createUser(auth, {
  email: 'ada@acme.test',
  name: 'Ada Lovelace',
  password: 'ada-password-long-1',
})
await addMember(auth, db, { workspaceSlug: acme.workspaceSlug, email: ada.email, role: 'member' })
await db
  .delete(projectMembers)
  .where(and(eq(projectMembers.userId, ada.id), eq(projectMembers.projectId, secret.id)))
const adaCookie = await signIn(app, ada.email, 'ada-password-long-1')

for (const projectId of [acme.project.id, secret.id, secret.id, rival.project.id]) {
  // oxlint-disable-next-line no-await-in-loop -- build numbers are handed out in order
  await seedBuild(db, projectId, { branch: 'main', status: 'error', prTitle: 'x' })
}
for (const projectId of [acme.project.id, secret.id, rival.project.id]) {
  // oxlint-disable-next-line no-await-in-loop -- three projects
  await refreshTriageProblems(db, projectId)
}

const url = (query = '', workspace = acme.workspaceSlug) =>
  `/api/workspaces/${workspace}/triage${query}`
const send = sender(() => app, acmeCookie)

describe('GET /api/workspaces/:workspace/triage', () => {
  it('pages through the projects of the workspace, with counts', async () => {
    const first = (await get(url('?limit=2&kind=failed'))).json()
    expect(first.items.map((i: { project: { slug: string } }) => i.project.slug)).toEqual([
      'secret',
      'secret',
    ])
    expect(first.items[0].build.createdAt).toMatch(/^\d{4}-.*Z$/)
    expect(first.counts).toMatchObject({ open: { total: 3, failed: 3 }, snoozed: 0 })
    const next = (await get(url(`?limit=2&kind=failed&cursor=${first.next}`))).json()
    expect(next.items.map((i: { project: { slug: string } }) => i.project.slug)).toEqual(['web'])
    expect(next.next).toBeNull()
  })

  it('is for members only, and a hidden project is as good as none', async () => {
    expect((await get(url(), '')).statusCode).toBe(401)
    expect((await get(url(), rivalCookie)).statusCode).toBe(404)
    expect((await get(url('', 'nope'))).statusCode).toBe(404)
    const seen = await get(url(), adaCookie)
    expect(seen.body).not.toContain('secret')
    expect(seen.json().counts.open.total).toBe(1)
    const hidden = await get(url('?project=secret'), adaCookie)
    const missing = await get(url('?project=nope'), adaCookie)
    expect([hidden.statusCode, hidden.body]).toEqual([404, missing.body])
    const cursor = (await get(url('?limit=1&project=secret'))).json().next
    expect((await get(url(`?cursor=${cursor}`), adaCookie)).statusCode).toBe(404)
  })

  it('refuses what it does not understand', async () => {
    const bad = Buffer.from('{"kind":"failed"}').toString('base64url')
    const odd = Buffer.from(
      JSON.stringify({ projectId: acme.project.id, kind: 'failed', key: 'build:x' }),
    ).toString('base64url')
    for (const query of ['?kind=x', '?limit=0', '?limit=101', '?cursor=x', `?cursor=${bad}`]) {
      // oxlint-disable-next-line no-await-in-loop -- a few requests
      expect((await get(url(query))).statusCode).toBe(400)
    }
    const nul = Buffer.from(
      JSON.stringify({ projectId: acme.project.id, kind: 'flaky', key: 'a\u0000' }),
    ).toString('base64url')
    expect((await get(url(`?cursor=${nul}`))).statusCode).toBe(400)
    expect((await get(url('?project=a%00'))).statusCode).toBe(400)
    const counts = `/api/workspaces/${acme.workspaceSlug}/builds/counts`
    expect((await get(`${counts}?project=a%00`)).statusCode).toBe(400)
    expect((await get(url(`?cursor=${odd}`))).statusCode).toBe(404)
  })

  it('moves an item to the snoozed list and back out of the count', async () => {
    const key = (await get(url('?project=web'))).json().items[0].key
    await send('POST', `/api/projects/${acme.workspaceSlug}/web/triage/snooze`, {
      payload: { kind: 'failed', key, choice: 'tomorrow' },
    })
    const after = (await get(url('?project=web'))).json()
    expect(after.items).toEqual([])
    expect(after.counts).toMatchObject({ open: { total: 0 }, snoozed: 1 })
    expect((await get(url('?snoozed=true'))).json().items).toMatchObject([{ key, snoozed: true }])
  })
})
