import { createProjectWithToken, createUser } from '@circi/auth'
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

const send = sender(() => app, acmeCookie)

const counts = (query = '', cookie?: string) =>
  get(`/api/workspaces/${acme.workspaceSlug}/builds/counts${query}`, cookie)

describe('builds and views counts', () => {
  it('counts the builds of a list in groups, without projects the person may not see', async () => {
    const all = (await counts('?group=project')).json()
    expect(all.groups.map((g: { key: string }) => g.key).toSorted()).toEqual(['secret', 'web'])
    const own = await counts('?group=project', adaCookie)
    expect(own.body).not.toContain('secret')
    expect(own.json().total).toBe(all.total - 2)
    expect((await counts('?status=error')).json()).toEqual({
      total: 3,
      groups: [{ key: 'failed', label: null, count: 3 }],
    })
    expect((await counts('?state=failed')).json().total).toBe(3)
    expect((await counts('?without=branch&state=review')).json()).toEqual({ total: 0, groups: [] })
    expect((await counts('?project=secret', adaCookie)).statusCode).toBe(404)
    expect((await counts('', rivalCookie)).statusCode).toBe(404)
    expect((await counts('?group=day')).statusCode).toBe(400)
  })

  it('refuses a NUL in any text filter, as the lists do', async () => {
    const base = `/api/workspaces/${acme.workspaceSlug}/builds`
    const project = `/api/projects/${acme.workspaceSlug}/web`
    for (const field of ['q', 'branch', 'branchContains', 'author', 'reviewer', 'name']) {
      for (const url of [base, `${base}/counts`, project]) {
        // oxlint-disable-next-line no-await-in-loop -- a few requests
        expect([url, field, (await get(`${url}?${field}=a%00`)).statusCode]).toEqual([
          url,
          field,
          400,
        ])
      }
    }
  })

  it("counts the person's own saved views", async () => {
    const views = `/api/workspaces/${acme.workspaceSlug}/views`
    expect((await get(`${views}/counts`)).json()).toEqual({ counts: [] })
    const made = await send('POST', views, { payload: { name: 'F', filters: { status: 'error' } } })
    const { id } = made.json()
    expect((await get(`${views}/counts`)).json()).toEqual({
      counts: [{ id, count: 3, more: false }],
    })
    expect((await get(`${views}/counts`, adaCookie)).json()).toEqual({ counts: [] })
    expect((await get(`${views}/counts`, rivalCookie)).statusCode).toBe(404)
  })
})
