import { type Auth, createUser } from '@circi/auth'
import * as schema from '@circi/db/schema'
import { createTestDb } from '@circi/db/testing'
import { FsStorage } from '@circi/storage'
import { useTempDir } from '@circi/testing'
import { fakeIdp, type FakeIdp } from '@circi/testing/hosts'
import { eq } from 'drizzle-orm'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { pino } from 'pino'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { buildServer } from '#http/app.ts'
import { authEndpoint } from '#http/routes/auth-endpoints.ts'
import { type Client, clientFor, signedInClient } from '#test/support/client.ts'
import { createTestAuth, ORIGIN } from '#test/support/helpers.ts'

let t: createTestDb.Result
const tempDir = useTempDir('circi-auth-endpoints')
let app: FastifyInstance
let auth: Auth
let idp: FakeIdp
/** Requests that reached better-auth, as `METHOD /path`. */
let reached: string[] = []

const ada = { email: 'ada@acme.test', name: 'Ada', password: 'password-of-ada-1' }

beforeAll(async () => {
  t = await createTestDb()
  idp = await fakeIdp('client-1')
  auth = createTestAuth(t.db, undefined, {
    rateLimit: false,
    sso: [
      {
        id: 'oidc',
        name: 'Acme SSO',
        clientId: 'client-1',
        clientSecret: 'shh',
        issuer: idp.issuer,
        trustedForEmail: true,
      },
    ],
  })
  const watched: Auth = Object.assign(Object.create(auth), {
    handler: (request: Request) => {
      reached.push(`${request.method} ${new URL(request.url).pathname}`)
      return auth.handler(request)
    },
  })
  app = buildServer({
    logger: pino({ level: 'silent' }),
    checks: [],
    dashboard: {
      db: t.db,
      auth: watched,
      storage: new FsStorage({ path: tempDir.path }),
      publicOrigin: ORIGIN,
      emailLogin: true,
      sso: [{ id: 'oidc', name: 'Acme SSO' }],
    },
  })
  await app.ready()
  await createUser(auth, ada)
})
beforeEach(() => {
  reached = []
})
afterAll(async () => {
  await app.close()
  await idp.close()
  await t.close()
})

/** Every endpoint better-auth and its plugins would serve, as `METHOD` and path. */
function betterAuthEndpoints(): { method: string; path: string }[] {
  return Object.values(auth.api).flatMap((endpoint: unknown) => {
    if (typeof endpoint !== 'function') return []
    const path: unknown = Reflect.get(endpoint, 'path')
    const options: unknown = Reflect.get(endpoint, 'options')
    const method: unknown =
      typeof options === 'object' && options !== null ? Reflect.get(options, 'method') : undefined
    if (typeof path !== 'string') return []
    return [method].flat().map((m) => ({
      method: String(m),
      path: path.replace(/:\w+/g, 'some-id'),
    }))
  })
}

const cookiesOf = (res: LightMyRequestResponse) =>
  [res.headers['set-cookie']]
    .flat()
    .filter(Boolean)
    .map((c) => String(c).split(';')[0])
    .join('; ')

/** Follows a provider sign-in or link from the URL it starts at, back through the callback. */
async function throughProvider(start: LightMyRequestResponse, cookie = '') {
  const authorize = await fetch(start.json().url, { redirect: 'manual' })
  const callback = new URL(authorize.headers.get('location') ?? '')
  return clientFor(app, [cookie, cookiesOf(start)].filter(Boolean).join('; ')).get(
    callback.pathname + callback.search,
  )
}

const providersOf = async (client: Client) => {
  const accounts: { providerId: string }[] = (await client.get('/api/auth/list-accounts')).json()
  return accounts.map((a) => a.providerId).toSorted()
}

describe('the endpoints under /api/auth', () => {
  it('serves only the listed ones: any other better-auth endpoint is not found', async () => {
    const ada1 = await signedInClient(app, ada)
    const unlisted = betterAuthEndpoints().filter((e) => authEndpoint(e.method, e.path) === 'never')
    expect(unlisted.length).toBeGreaterThan(50)
    reached = []
    const answers = await Promise.all(
      unlisted.map(async ({ method, path }) => {
        const url = `/api/auth${path}`
        const res = method === 'GET' ? await ada1.get(url) : await ada1.send('POST', url, {})
        return `${method} ${path} ${res.statusCode}`
      }),
    )
    expect(answers).toEqual(unlisted.map((e) => `${e.method} ${e.path} 404`))
    expect(reached).toEqual([])
  })

  it('lists exactly these', () => {
    const listed = betterAuthEndpoints()
      .filter((e) => authEndpoint(e.method, e.path) !== 'never')
      .map((e) => `${e.method} ${e.path}`)
    expect(listed.toSorted()).toEqual([
      'GET /callback/some-id',
      'GET /error',
      'GET /get-session',
      'GET /list-accounts',
      'GET /list-sessions',
      'GET /organization/get-full-organization',
      'GET /organization/get-invitation',
      'GET /sso/callback/some-id',
      'GET /verify-email',
      'POST /change-email',
      'POST /change-password',
      'POST /email-otp/send-verification-otp',
      'POST /link-social',
      'POST /organization/accept-invitation',
      'POST /organization/cancel-invitation',
      'POST /organization/invite-member',
      'POST /organization/remove-member',
      'POST /organization/update-member-role',
      'POST /revoke-other-sessions',
      'POST /revoke-session',
      'POST /sign-in/email',
      'POST /sign-in/email-otp',
      'POST /sign-in/social',
      'POST /sign-in/sso',
      'POST /sign-out',
      'POST /unlink-account',
      'POST /update-user',
    ])
  })

  it('matches a path only as written', async () => {
    for (const path of [
      '/get-session/',
      '//get-session',
      '/%67et-session',
      '/callback/a/b',
      '/callback/a%2Fb',
      '/sso/callback/',
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- tiny fixed list
      const res = await clientFor(app).get(`/api/auth${path}`)
      expect([path, res.statusCode]).toEqual([path, 404])
    }
    expect(reached).toEqual([])
  })
})

describe('the sign-in and account flows through the listed endpoints', () => {
  it('signs in with a password, reads the session, and signs out', async () => {
    const me = await signedInClient(app, ada)
    expect((await me.get('/api/auth/get-session')).json().user.email).toBe(ada.email)
    expect((await me.send('POST', '/api/auth/sign-out', {})).statusCode).toBe(200)
    expect((await me.get('/api/projects')).statusCode).toBe(401)
  })

  it('changes the name and password, and ends one session or all the others', async () => {
    const bea = { email: 'bea@acme.test', name: 'Bea', password: 'password-of-bea-1' }
    await createUser(auth, bea)
    const here = await signedInClient(app, bea)
    const there = await signedInClient(app, bea)
    const third = await signedInClient(app, bea)

    expect((await here.send('POST', '/api/auth/update-user', { name: 'Bee' })).statusCode).toBe(200)
    const own: { session: { token: string } } = (await there.get('/api/auth/get-session')).json()
    const sessions: { token: string }[] = (await here.get('/api/auth/list-sessions')).json()
    expect(sessions).toHaveLength(3)
    await here.send('POST', '/api/auth/revoke-session', { token: own.session.token })
    expect((await there.get('/api/projects')).statusCode).toBe(401)
    expect((await third.get('/api/projects')).statusCode).toBe(200)
    await here.send('POST', '/api/auth/revoke-other-sessions', {})
    expect((await third.get('/api/projects')).statusCode).toBe(401)

    const changed = await here.send('POST', '/api/auth/change-password', {
      currentPassword: bea.password,
      newPassword: 'password-of-bea-2',
    })
    expect(changed.statusCode).toBe(200)
    await signedInClient(app, { ...bea, password: 'password-of-bea-2' })
  })

  it('links a provider, signs in through it, and unlinks it', async () => {
    const me = await signedInClient(app, ada)
    idp.identity = { sub: 'ada-1', email: ada.email, name: 'Ada', email_verified: true }
    const link = await me.send('POST', '/api/auth/link-social', {
      provider: 'oidc',
      callbackURL: '/account/profile',
    })
    expect(link.statusCode).toBe(200)
    expect((await throughProvider(link, me.cookie)).headers.location).toBe('/account/profile')
    expect(await providersOf(me)).toEqual(['credential', 'oidc'])

    const start = await clientFor(app).send('POST', '/api/auth/sign-in/social', {
      provider: 'oidc',
      callbackURL: '/',
    })
    const viaProvider = clientFor(app, cookiesOf(await throughProvider(start)))
    expect((await viaProvider.get('/api/projects')).statusCode).toBe(200)

    const accounts: { id: string; providerId: string }[] = (
      await me.get('/api/auth/list-accounts')
    ).json()
    const oidc = accounts.find((a) => a.providerId === 'oidc')
    const unlink = await me.send('POST', '/api/auth/unlink-account', {
      providerId: 'oidc',
      accountId: oidc?.id,
    })
    expect(unlink.statusCode).toBe(200)
    expect(await providersOf(me)).toEqual(['credential'])
  })

  it('shows the error page when a provider sends someone back without a sign-in to finish', async () => {
    const res = await clientFor(app).get('/api/auth/callback/oidc?code=x&state=y')
    expect(res.statusCode).toBe(302)
    const target = new URL(res.headers.location ?? '', ORIGIN)
    expect(target.pathname).toBe('/api/auth/error')
    expect((await clientFor(app).get(target.pathname + target.search)).statusCode).not.toBe(404)
  })

  it('takes a provider sign-in through its page', async () => {
    const idToken = { token: 'a.b.c' }
    const body = { provider: 'oidc', idToken, callbackURL: '/' }
    const signIn = await clientFor(app).send('POST', '/api/auth/sign-in/social', body)
    expect(signIn.statusCode).toBe(400)
    expect(signIn.json().code).toBe('ID_TOKEN_NOT_SUPPORTED')
    const link = await (await signedInClient(app, ada)).send('POST', '/api/auth/link-social', body)
    expect(link.statusCode).toBe(400)
    const users = await t.db.select().from(schema.user).where(eq(schema.user.name, 'X'))
    expect(users).toEqual([])
  })
})
