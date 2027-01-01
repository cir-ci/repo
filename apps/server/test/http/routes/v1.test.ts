import { Readable } from 'node:stream'

import type { Auth } from '@circi/auth'
import { rotateProjectToken } from '@circi/auth'
import { getBuild, getFile } from '@circi/db/queries'
import { createTestDb, seedAccount } from '@circi/db/testing'
import { recordPullRequestTitle } from '@circi/services'
import { FsStorage, type StorageDriver } from '@circi/storage'
import { sha256, useTempDir } from '@circi/testing'
import type { FastifyInstance } from 'fastify'
import { pino } from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { buildServer } from '#http/app.ts'
import { createTestAuth, ORIGIN, seedTenant } from '#test/support/helpers.ts'

const logger = pino({ level: 'silent' })
const png = (text: string) => Buffer.from(`\x89PNG fake ${text}`)

let t: createTestDb.Result
const tempDir = useTempDir('circi-api')
let app: FastifyInstance
let betterAuth: Auth

beforeAll(async () => {
  t = await createTestDb()
  betterAuth = createTestAuth(t.db)
  app = buildServer({
    logger,
    checks: [],
    api: {
      db: t.db,
      auth: betterAuth,
      storage: new FsStorage({ path: tempDir.path }),
      publicOrigin: ORIGIN,
    },
  })
  await app.ready()
})
afterAll(async () => {
  await app.close()
  await t.close()
})

const auth = (token: string) => ({ authorization: `Bearer ${token}` })
const fileEntry = (b: Buffer) => ({ sha256: sha256(b), size: b.length, contentType: 'image/png' })

async function createBuild(token: string, files: Buffer[], extra: Record<string, unknown> = {}) {
  return app.inject({
    method: 'POST',
    url: '/v1/builds',
    headers: auth(token),
    payload: { commitSha: 'abcdef1', branch: 'main', files: files.map(fileEntry), ...extra },
  })
}

async function upload(token: string, b: Buffer, hash = sha256(b)) {
  return app.inject({
    method: 'PUT',
    url: `/v1/files/${hash}`,
    headers: { ...auth(token), 'content-type': 'image/png' },
    payload: b,
  })
}

describe('build author', () => {
  it('stores the author the CI sends and matches a linked member', async () => {
    const tenant = await seedTenant(betterAuth, t.db)
    await seedAccount(t.db, { userId: tenant.owner.id, accountId: '8675309' })
    const res = await createBuild(tenant.token, [png('a')], {
      author: { login: 'octocat', provider: 'github', providerId: '8675309' },
    })
    expect(res.statusCode).toBe(201)
    const build = await getBuild(t.db, res.json().build.id)
    expect(build).toMatchObject({
      authorLogin: 'octocat',
      authorEmail: null,
      authorUserId: tenant.owner.id,
    })
  })

  it('accepts a build without an author, and refuses an empty login', async () => {
    const tenant = await seedTenant(betterAuth, t.db)
    const plain = await createBuild(tenant.token, [png('b')])
    expect(plain.statusCode).toBe(201)
    expect(await getBuild(t.db, plain.json().build.id)).toMatchObject({ authorLogin: null })
    const bad = await createBuild(tenant.token, [png('c')], { author: { login: '' } })
    expect(bad.statusCode).toBe(400)
  })
})

const stored = async (res: Awaited<ReturnType<typeof createBuild>>) => {
  expect(res.statusCode).toBe(201)
  const { prTitle, commitTitle } = (await getBuild(t.db, res.json().build.id)) ?? {}
  return [prTitle, commitTitle]
}

describe('build title', () => {
  it('is cleaned and cut, never a reason to refuse a build', async () => {
    const { token } = await seedTenant(betterAuth, t.db)
    const res = await createBuild(token, [png('a')], {
      prNumber: 5,
      prTitle: `\u202e<b>Home</b>\u0000 ${'x'.repeat(5000)}`,
      commitTitle: 'Fix the menu\n\nbody',
    })
    const [prTitle, commitTitle] = await stored(res)
    expect(prTitle).toMatch(/^<b>Home<\/b> x+…$/)
    expect(prTitle).toHaveLength(200)
    expect(commitTitle).toBe('Fix the menu')
  })

  it('is null for a CLI that sends none', async () => {
    const { token } = await seedTenant(betterAuth, t.db)
    expect(await stored(await createBuild(token, [png('a')]))).toEqual([null, null])
  })

  it("is the one the git host told for a CI that doesn't know it, and only for that pull request", async () => {
    const { token, project } = await seedTenant(betterAuth, t.db)
    await createBuild(token, [png('a')], { prNumber: 5 })
    const told = { title: 'New home', updatedAt: '2026-05-01T10:00:00Z' }
    await recordPullRequestTitle(t.db, { projectId: project.id, prNumber: 5, ...told })
    const next = { commitSha: 'abcdef2', prNumber: 5 }
    expect(await stored(await createBuild(token, [png('a')], next))).toEqual(['New home', null])
    const other = { commitSha: 'abcdef3', prNumber: 6, commitTitle: 'c' }
    expect(await stored(await createBuild(token, [png('a')], other))).toEqual([null, 'c'])
    const none = { commitSha: 'abcdef4', prTitle: 'No pull request' }
    expect(await stored(await createBuild(token, [png('a')], none))).toEqual([null, null])
  })
})

describe('a build from a fork', () => {
  it("keeps the fork's main apart from the project's default branch, and other names as they are", async () => {
    const tenant = await seedTenant(betterAuth, t.db)
    const branchOf = async (extra: object) => {
      const res = await createBuild(tenant.token, [png('fork')], { prNumber: 3, ...extra })
      expect(res.statusCode).toBe(201)
      return (await getBuild(t.db, res.json().build.id))?.branch
    }
    expect(await branchOf({ branch: 'main', fromFork: true })).toBe('fork:main')
    expect(await branchOf({ branch: 'patch-1', fromFork: true })).toBe('patch-1')
    expect(await branchOf({ branch: 'main' })).toBe('main')
  })
})

describe('authentication', () => {
  it('requires a valid project token', async () => {
    const none = await app.inject({ method: 'GET', url: '/v1/project' })
    expect(none.statusCode).toBe(401)
    expect(none.headers['www-authenticate']).toBe('Bearer')
    const wrong = await app.inject({
      method: 'GET',
      url: '/v1/project',
      headers: auth(`circi_${'x'.repeat(43)}`),
    })
    expect(wrong.statusCode).toBe(401)
  })

  it("describes the token's project", async () => {
    const { project, token } = await seedTenant(betterAuth, t.db, { defaultBranch: 'trunk' })
    const res = await app.inject({ method: 'GET', url: '/v1/project', headers: auth(token) })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ slug: project.slug, defaultBranch: 'trunk' })
    expect(res.json().dashboardUrl).toMatch(new RegExp(`^${ORIGIN}/workspace-\\d+/web$`))
  })

  it('stops accepting a token as soon as it is rotated', async () => {
    const tenant = await seedTenant(betterAuth, t.db)
    const ok = await app.inject({ method: 'GET', url: '/v1/project', headers: auth(tenant.token) })
    expect(ok.statusCode).toBe(200)
    const { token: fresh } = await rotateProjectToken(betterAuth, t.db, {
      workspaceSlug: tenant.workspaceSlug,
      projectSlug: 'web',
    })
    const old = await app.inject({ method: 'GET', url: '/v1/project', headers: auth(tenant.token) })
    expect(old.statusCode).toBe(401)
    const now = await app.inject({ method: 'GET', url: '/v1/project', headers: auth(fresh) })
    expect(now.statusCode).toBe(200)
  })

  it('does not take a dashboard session as a CI credential', async () => {
    const tenant = await seedTenant(betterAuth, t.db)
    const res = await app.inject({
      method: 'GET',
      url: '/v1/project',
      headers: { authorization: `Bearer ${tenant.owner.password}` },
    })
    expect(res.statusCode).toBe(401)
  })
})

describe('upload flow (local-disk storage)', () => {
  it('creates a build, uploads through the API, finalizes and enqueues processing', async () => {
    const { token } = await seedTenant(betterAuth, t.db)
    const a = png('a')
    const b = png('b')
    const created = await createBuild(token, [a, b])
    expect(created.statusCode).toBe(201)
    const body = created.json()
    expect(body.build).toMatchObject({ number: 1, status: 'uploading' })
    expect(body.build.url).toMatch(/\/builds\/1$/)
    expect(body.uploads).toHaveLength(2)
    expect(body.uploads[0]).toMatchObject({
      method: 'PUT',
      auth: 'token',
      url: expect.stringMatching(new RegExp(`^${ORIGIN}/v1/files/[0-9a-f]{64}$`)),
    })

    const uploaded = await Promise.all([a, b].map((f) => upload(token, f)))
    expect(uploaded.map((r) => r.statusCode)).toEqual([201, 201])

    const fin = await app.inject({
      method: 'POST',
      url: `/v1/builds/${body.build.id}/finalize`,
      headers: auth(token),
      payload: {
        screenshots: [
          { name: 'home', sha256: sha256(a) },
          { name: 'login', sha256: sha256(b), metadata: { browser: 'chromium' } },
        ],
      },
    })
    expect(fin.statusCode).toBe(200)
    expect(fin.json()).toMatchObject({ complete: true, build: { status: 'processing' } })

    const status = await app.inject({
      method: 'GET',
      url: `/v1/builds/${body.build.id}/status`,
      headers: auth(token),
    })
    expect(status.json()).toMatchObject({
      outcome: { state: 'pending' },
      gate: 'exit-code',
      build: { status: 'processing' },
    })
  })

  it('does not ask for files the server already has (dedup)', async () => {
    const { token } = await seedTenant(betterAuth, t.db)
    const c = png('c')
    const first = (await createBuild(token, [c])).json()
    await upload(token, c)
    expect(first.uploads).toHaveLength(1)
    const second = (await createBuild(token, [c])).json()
    expect(second.uploads).toEqual([])
  })

  it('rejects bytes that do not match the hash and stores nothing', async () => {
    const { token } = await seedTenant(betterAuth, t.db)
    const good = png('good')
    await createBuild(token, [good])
    const res = await upload(token, png('evil'), sha256(good))
    expect(res.statusCode).toBe(422)
    const row = await getFile(t.db, sha256(good))
    expect(row?.status).toBe('pending')
  })

  it('refuses uploads nobody asked for', async () => {
    const { token } = await seedTenant(betterAuth, t.db)
    expect((await upload(token, png('unrequested'))).statusCode).toBe(404)
  })

  it('answers 409 with the missing hashes when finalizing too early', async () => {
    const { token } = await seedTenant(betterAuth, t.db)
    const d = png('d')
    const build = (await createBuild(token, [d])).json().build
    const res = await app.inject({
      method: 'POST',
      url: `/v1/builds/${build.id}/finalize`,
      headers: auth(token),
      payload: { screenshots: [{ name: 'x', sha256: sha256(d) }] },
    })
    expect(res.statusCode).toBe(409)
    expect(res.json().missing).toEqual([sha256(d)])
  })

  it('answers a finalize sent again like the first, and still refuses a different set', async () => {
    const { token } = await seedTenant(betterAuth, t.db)
    const a = png('retry-a')
    const b = png('retry-b')
    const build = (await createBuild(token, [a, b])).json().build
    await Promise.all([a, b].map((f) => upload(token, f)))
    const finalize = (screenshots: { name: string; sha256: string }[]) =>
      app.inject({
        method: 'POST',
        url: `/v1/builds/${build.id}/finalize`,
        headers: auth(token),
        payload: { screenshots },
      })
    const both = [
      { name: 'home', sha256: sha256(a) },
      { name: 'login', sha256: sha256(b) },
    ]
    const first = await finalize(both)
    expect(first.statusCode).toBe(200)
    // The answer was lost: the CLI sends it again, and the build is already processing.
    const again = await finalize(both)
    expect(again.statusCode).toBe(200)
    expect(again.json()).toMatchObject({
      complete: true,
      shardsReceived: 1,
      shardsTotal: 1,
      build: { id: build.id, status: 'processing' },
    })
    // Genuinely different calls are still refused.
    expect((await finalize([{ name: 'home', sha256: sha256(a) }])).statusCode).toBe(409)
    expect((await finalize([])).statusCode).toBe(409)
  })

  it('returns the build a create already made when it is sent again with its idempotency key', async () => {
    const { token } = await seedTenant(betterAuth, t.db)
    const f = png('keyed')
    const send = (key: string) =>
      app.inject({
        method: 'POST',
        url: '/v1/builds',
        headers: { ...auth(token), 'idempotency-key': key },
        payload: { commitSha: 'abcdef1', branch: 'main', files: [fileEntry(f)] },
      })
    const first = await send('key-1')
    const again = await send('key-1')
    expect(first.statusCode).toBe(201)
    expect(again.statusCode).toBe(201)
    expect(again.json().build.id).toBe(first.json().build.id)
    expect(again.json().build.number).toBe(1)
    // Another key, or none, is a new build.
    const other = await send('key-2')
    expect(other.json().build.number).toBe(2)
    expect((await createBuild(token, [f])).json().build.number).toBe(3)
    // And two at once make one.
    const [x, y] = await Promise.all([send('key-3'), send('key-3')])
    expect(x.json().build.id).toBe(y.json().build.id)
  })

  it('validates input', async () => {
    const { token } = await seedTenant(betterAuth, t.db)
    const jpeg = await app.inject({
      method: 'POST',
      url: '/v1/builds',
      headers: auth(token),
      payload: {
        commitSha: 'abcdef1',
        files: [{ sha256: 'a'.repeat(64), size: 1, contentType: 'image/jpeg' }],
      },
    })
    expect(jpeg.statusCode).toBe(400)
    expect(jpeg.json().error).toMatch(/Content type/)
    const badSha = await app.inject({
      method: 'POST',
      url: '/v1/builds',
      headers: auth(token),
      payload: { commitSha: 'nope', files: [] },
    })
    expect(badSha.statusCode).toBe(400)
  })

  it("hides other projects' builds", async () => {
    const owner = await seedTenant(betterAuth, t.db)
    const other = await seedTenant(betterAuth, t.db)
    const build = (await createBuild(owner.token, [])).json().build
    const res = await app.inject({
      method: 'GET',
      url: `/v1/builds/${build.id}/status`,
      headers: auth(other.token),
    })
    expect(res.statusCode).toBe(404)
  })
})

/** Minimal S3 stand-in: presigned URLs, and `head` reporting the checksum of what was "uploaded". */
class FakeS3 implements StorageDriver {
  readonly kind = 's3' as const
  readonly objects = new Map<string, Buffer>()
  async put(key: string, body: Readable | Uint8Array): Promise<StorageDriver.PutResult> {
    const bytes =
      body instanceof Uint8Array ? Buffer.from(body) : Buffer.concat(await body.toArray())
    this.objects.set(key, bytes)
    return { size: bytes.length, sha256: sha256(bytes) }
  }
  async get(key: string): Promise<Readable> {
    return Readable.from([this.objects.get(key) ?? Buffer.alloc(0)])
  }
  async head(key: string): Promise<StorageDriver.ObjectInfo | null> {
    const b = this.objects.get(key)
    return b ? { size: b.length, sha256: sha256(b) } : null
  }
  async delete(key: string): Promise<void> {
    this.objects.delete(key)
  }
  async presignPut(key: string): Promise<StorageDriver.PresignedPut> {
    return {
      url: `https://s3.example/${key}?sig=x`,
      method: 'PUT',
      headers: { 'x-amz-checksum-sha256': 'x' },
    }
  }
  async healthCheck(): Promise<void> {}
}

describe('upload flow (direct-to-S3)', () => {
  it('hands out presigned URLs and verifies the stored checksum at finalize', async () => {
    const s3 = new FakeS3()
    const s3App = buildServer({
      logger,
      checks: [],
      api: { db: t.db, auth: betterAuth, storage: s3, publicOrigin: ORIGIN },
    })
    await s3App.ready()
    try {
      const { token } = await seedTenant(betterAuth, t.db)
      const e = png('s3-e')
      const created = await s3App.inject({
        method: 'POST',
        url: '/v1/builds',
        headers: auth(token),
        payload: { commitSha: 'abcdef1', files: [fileEntry(e)] },
      })
      const { build, uploads } = created.json()
      expect(uploads[0]).toMatchObject({
        auth: 'none',
        url: expect.stringContaining('https://s3.example/'),
      })

      const finalize = () =>
        s3App.inject({
          method: 'POST',
          url: `/v1/builds/${build.id}/finalize`,
          headers: auth(token),
          payload: { screenshots: [{ name: 'e', sha256: sha256(e) }] },
        })
      // Nothing uploaded yet → missing.
      expect((await finalize()).statusCode).toBe(409)

      // The client uploads straight to "S3"; the key comes from the URL the server handed out.
      const key = new URL(uploads[0].url).pathname.slice(1)
      await s3.put(key, png('tampered'))
      expect((await finalize()).statusCode).toBe(409)

      await s3.put(key, e)
      const ok = await finalize()
      expect(ok.statusCode).toBe(200)
      expect(ok.json()).toMatchObject({ complete: true })
    } finally {
      await s3App.close()
    }
  })
})
