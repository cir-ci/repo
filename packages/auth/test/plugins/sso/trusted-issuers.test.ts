import { createTestDb, seedWorkspace, seedSsoProvider } from '@circi/db/testing'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { trustedOriginsFor, withTrustedIssuer } from '#plugins/sso/trusted-issuers.ts'

let t: createTestDb.Result
beforeAll(async () => {
  t = await createTestDb()
})
afterAll(async () => {
  await t.close()
})

describe('trustedOriginsFor', () => {
  const signIn = new Request('https://ci.acme.io/api/auth/sign-in/sso', { method: 'POST' })
  const callback = new Request('https://ci.acme.io/api/auth/sso/callback/acme-sso?code=1')

  it('lists the issuers of workspaces that pass the address check, for their sign-ins', async () => {
    const { owner, workspace } = await seedWorkspace(t.db)
    await seedSsoProvider(t.db, {
      workspaceId: workspace.id,
      userId: owner.id,
      issuer: 'https://login.acme.io/realms/x',
      domain: 'login.acme.io',
    })
    await seedSsoProvider(t.db, {
      workspaceId: workspace.id,
      userId: owner.id,
      issuer: 'not a url',
      domain: 'x',
    })
    await seedSsoProvider(t.db, {
      workspaceId: workspace.id,
      userId: owner.id,
      issuer: 'http://127.0.0.1:4000',
    })
    await seedSsoProvider(t.db, {
      workspaceId: null,
      userId: owner.id,
      issuer: 'https://no-workspace.example.com',
    })
    expect(await trustedOriginsFor(t.db)(signIn)).toEqual(['https://login.acme.io'])
    expect(await trustedOriginsFor(t.db)(callback)).toEqual(['https://login.acme.io'])
    expect((await trustedOriginsFor(t.db, { allowPrivate: true })(signIn)).toSorted()).toEqual([
      'http://127.0.0.1:4000',
      'https://login.acme.io',
    ])
  })

  it('trusts no issuer for any other request, or while starting up', async () => {
    const other = new Request('https://ci.acme.io/api/auth/sign-in/email', { method: 'POST' })
    expect(await trustedOriginsFor(t.db)(other)).toEqual([])
  })

  it('needs no tables while better-auth starts up, before the migrations', async () => {
    const empty = await createTestDb({ empty: true })
    try {
      expect(await trustedOriginsFor(empty.db)()).toEqual([])
    } finally {
      await empty.close()
    }
  })
})

describe('withTrustedIssuer', () => {
  it('trusts the origin only while the call runs', async () => {
    const context = { trustedOrigins: ['https://ci.acme.io'] }
    const auth = { $context: Promise.resolve(context) }
    let during: string[] = []
    await withTrustedIssuer(auth, 'https://idp.example.com/path', async () => {
      during = [...context.trustedOrigins]
    })
    expect(during).toEqual(['https://ci.acme.io', 'https://idp.example.com'])
    expect(context.trustedOrigins).toEqual(['https://ci.acme.io'])
  })

  it('withdraws the trust even when the call fails', async () => {
    const context = { trustedOrigins: [] as string[] }
    await withTrustedIssuer({ $context: Promise.resolve(context) }, 'https://idp.example.com', () =>
      Promise.reject(new Error('discovery failed')),
    ).catch(() => {})
    expect(context.trustedOrigins).toEqual([])
  })
})
