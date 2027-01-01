import { allowPrivateHosts, sealSecret } from '@circi/core/node'
import * as schema from '@circi/db/schema'
import { createTestDb, seedWorkspace } from '@circi/db/testing'
import type { outboundFetch } from '@circi/integrations'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'

import {
  checkPrivateConnections,
  privateIssuerNotices,
} from '#src/integration-admin/private-addresses.ts'

const authSecret = 'a-test-secret-of-at-least-32-characters'
/** Names under corp.example are on the private network, the others are public. */
let nameServerDown = false
const resolve: NonNullable<outboundFetch.Options['resolve']> = (host, done) => {
  if (nameServerDown) done(new Error('no name server'), [])
  else
    done(null, [{ address: host.endsWith('corp.example') ? '10.1.2.3' : '203.0.113.7', family: 4 }])
}

let t: createTestDb.Result
beforeAll(async () => {
  t = await createTestDb()
})
afterEach(() => allowPrivateHosts([]))
afterAll(() => t.close())

const check = () => checkPrivateConnections(t.db, { authSecret, resolve })
const noticesOf = (userId: string) =>
  t.db.select().from(schema.notifications).where(eq(schema.notifications.userId, userId))

it('marks connections on a private network, tells their people once, and unmarks allowed ones', async () => {
  const { workspace, owner } = await seedWorkspace(t.db)
  await t.db.insert(schema.user).values({
    id: 'operator',
    name: 'Operator',
    email: 'operator@corp.example',
    role: 'admin',
  })
  const connect = (kind: string, credentials: object) =>
    t.db.insert(schema.integrations).values({
      workspaceId: workspace.id,
      kind,
      displayName: kind,
      externalId: kind,
      encryptedCredentials: sealSecret(authSecret, JSON.stringify(credentials)),
    })
  await connect('gitlab', { baseUrl: 'https://gitlab.corp.example', token: 'tok' })
  await connect('jira', { siteUrl: 'https://acme.example', email: 'a@acme.test', apiToken: 't' })
  await t.db.insert(schema.ssoProvider).values({
    id: 'p1',
    providerId: 'acme-sso',
    issuer: 'https://idp.corp.example',
    domain: 'idp.corp.example',
    workspaceId: workspace.id,
    userId: owner.id,
  })

  // The server and the worker start together.
  const [found] = await Promise.all([check(), check()])
  expect(found.map((f) => f.host)).toEqual(['gitlab.corp.example', 'idp.corp.example'])
  nameServerDown = true
  await check()
  nameServerDown = false
  await check()
  // One for each connection, however often the server starts.
  expect(await noticesOf(owner.id)).toHaveLength(2)
  const told = await noticesOf('operator')
  expect(told).toHaveLength(2)
  expect(told[0]?.workspaceId).toBeNull()
  expect((await privateIssuerNotices(t.db)).get('acme-sso')).toContain('idp.corp.example')
  const state = async () =>
    (await t.db.select().from(schema.integrations)).map((i) => [
      i.kind,
      i.needsAttention,
      i.needsAttentionReason?.includes('WEBHOOK_ALLOWED_PRIVATE_HOSTS') ?? false,
    ])
  expect(await state()).toEqual(
    expect.arrayContaining([
      ['gitlab', true, true],
      ['jira', false, false],
    ]),
  )

  allowPrivateHosts(['gitlab.corp.example', 'idp.corp.example'])
  expect(await check()).toEqual([])
  expect(await state()).toEqual(
    expect.arrayContaining([
      ['gitlab', false, false],
      ['jira', false, false],
    ]),
  )
  expect((await privateIssuerNotices(t.db)).size).toBe(0)
})
