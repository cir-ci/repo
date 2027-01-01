import { sealSecret } from '@circi/core/node'
import { getBuild, listBuildReviews } from '@circi/db/queries'
import * as schema from '@circi/db/schema'
import {
  createTestDb,
  seedAccount,
  seedBuild,
  seedGitLink,
  seedChangedSnapshots,
} from '@circi/db/testing'
import { ProviderApiError, providerRegistry } from '@circi/integrations/git'
import { gitlabCredentials, gitlabWebhookVerifier } from '@circi/integrations/gitlab'
import { completeBuild, ensureWebhookSecret } from '@circi/services'
import { eq } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import { pino } from 'pino'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { buildServer } from '#http/app.ts'
import { createTestAuth, seedTenant, type Tenant } from '#test/support/helpers.ts'

const SECRET = 'gl-webhook-secret'
const AUTH_SECRET = 'instance-secret-long-enough-for-test'
const GITLAB_ID = '4321'

let t: createTestDb.Result
let app: FastifyInstance
let acme: Tenant
const sent: string[] = []
/** The integration of acme, and the secret of its own webhook address. */
let integration = { id: '', secret: '' }
/** What GitLab has: notes and merge requests by the path the API names them with. */
const onGitlab = new Map<string, object>()
let gitlabDown = false
let gitlabRefuses = false
let n = 0

beforeAll(async () => {
  t = await createTestDb()
  const auth = createTestAuth(t.db)
  acme = await seedTenant(auth, t.db)
  await seedGitLink(t.db, acme.project.id, {
    kind: 'gitlab',
    externalId: 'gitlab.example.com#7',
    repoRef: 'Acme/Tools/Web',
    encryptedCredentials: sealSecret(
      AUTH_SECRET,
      gitlabCredentials('https://gitlab.example.com', 'tok'),
    ),
  })
  integration = await ownWebhook(acme)
  // The owner signed in with GitLab.
  await seedAccount(t.db, { userId: acme.owner.id, accountId: GITLAB_ID, providerId: 'gitlab' })
  app = buildServer({
    logger: pino({ level: 'silent' }),
    checks: [],
    gitWebhook: {
      db: t.db,
      authSecret: AUTH_SECRET,
      publicOrigin: 'https://ci.acme.io',
      logger: pino({ level: 'silent' }),
      // The fake GitLab edge: verifies the token, and records what is said on GitLab.
      providers: providerRegistry({
        gitlab: {
          ...gitlabWebhookVerifier(SECRET),
          react: async (
            repo: string,
            mr: number,
            noteId: string,
            emoji: string,
            credentials?: string,
          ) => {
            sent.push(
              `react ${repo}!${mr} ${noteId} ${emoji} ${JSON.parse(credentials ?? '{}').token}`,
            )
          },
          readNote: async (repo: string, mr: number, id: string) =>
            found(`${repo.toLowerCase()}!${mr}/${id}`),
          readMergeRequest: async (repo: string, mr: number) =>
            found(`${repo.toLowerCase()}!${mr}`),
          reply: async (_repo: string, mr: number, body: string) => {
            sent.push(`reply ${mr}: ${body}`)
          },
        },
      }),
    },
  })
  await app.ready()
})
afterAll(async () => {
  await app.close()
  await t.close()
})

function found(path: string): object {
  if (gitlabRefuses) throw new ProviderApiError(403, 'GitLab: 403 Forbidden')
  if (gitlabDown) throw new ProviderApiError(502, 'GitLab: 502 Bad gateway')
  const value = onGitlab.get(path)
  if (!value) throw new ProviderApiError(404, 'GitLab: 404 Not found')
  return value
}

/** The GitLab integration a tenant's project reports to, with its own webhook secret. */
async function ownWebhook(tenant: Tenant) {
  const [row] = await t.db
    .select({ id: schema.integrationProjects.integrationId })
    .from(schema.integrationProjects)
    .where(eq(schema.integrationProjects.projectId, tenant.project.id))
  const id = row?.id ?? ''
  const secret = await ensureWebhookSecret(t.db, {
    integrationId: id,
    kind: 'gitlab',
    authSecret: AUTH_SECRET,
  })
  return { id, secret: secret ?? '' }
}

async function changedBuild(mr: number, projectId = acme.project.id) {
  n += 1
  const build = await seedBuild(t.db, projectId, {
    commitSha: `abc${1000 + n}`,
    branch: 'feature',
    prNumber: mr,
    status: 'processing',
  })
  await seedChangedSnapshots(t.db, build.id)
  await completeBuild(
    t.db,
    { ...build, status: 'processing' },
    { conclusion: 'changes_detected', approval: 'none' },
  )
  return build
}

function deliver(
  event: string,
  payload: unknown,
  options: { uuid?: string; token?: string | null; url?: string } = {},
) {
  n += 1
  return app.inject({
    method: 'POST',
    url: options.url ?? `/webhooks/gitlab/${integration.id}`,
    headers: {
      'content-type': 'application/json',
      'x-gitlab-event': event,
      'x-gitlab-event-uuid': options.uuid ?? `u-${n}`,
      ...(options.token === null ? {} : { 'x-gitlab-token': options.token ?? integration.secret }),
    },
    payload: JSON.stringify(payload),
  })
}

const project = {
  path_with_namespace: 'acme/tools/web',
  web_url: 'https://gitlab.example.com/acme/tools/web',
}
const note = (mr: number, text: string, userId = GITLAB_ID, extra: object = {}) => ({
  object_kind: 'note',
  user: { id: Number(userId), username: 'ann' },
  project,
  object_attributes: {
    id: 555,
    note: text,
    noteable_type: 'MergeRequest',
    action: 'create',
    ...extra,
  },
  merge_request: { iid: mr },
})
const reviewState = async (id: string) => (await getBuild(t.db, id))?.reviewStatus

const manual = (value: boolean) =>
  t.db
    .update(schema.projects)
    .set({ autoApproveNoChanges: !value })
    .where(eq(schema.projects.id, acme.project.id))
const noChanges = async (mr: number, status: 'complete' | 'processing' = 'complete') => {
  n += 1
  return seedBuild(t.db, acme.project.id, {
    commitSha: `fed${3000 + n}`,
    branch: 'feature',
    prNumber: mr,
    status,
    ...(status === 'complete' ? { conclusion: 'no_changes' as const } : {}),
  })
}

describe('GitLab webhook', () => {
  it('refuses a missing or wrong token, and a delivery nobody can identify is still counted once', async () => {
    expect((await deliver('Push Hook', {}, { token: 'wrong' })).statusCode).toBe(401)
    expect((await deliver('Push Hook', {}, { token: null })).statusCode).toBe(401)
    expect((await deliver('Push Hook', {})).statusCode).toBe(200)
  })

  it('the merge request author replaces the login CI sent', async () => {
    n += 1
    const build = await seedBuild(t.db, acme.project.id, {
      commitSha: `def${2000 + n}`,
      branch: 'feature',
      prNumber: 31,
      author: { login: 'ci-pusher' },
    })
    const res = await deliver('Merge Request Hook', {
      object_kind: 'merge_request',
      user: { id: Number(GITLAB_ID), username: 'ann' },
      project,
      object_attributes: { iid: 31, action: 'open', author_id: Number(GITLAB_ID) },
    })
    expect(res.statusCode).toBe(200)
    expect(await getBuild(t.db, build.id)).toMatchObject({
      authorLogin: 'ann',
      authorUserId: acme.owner.id,
    })
  })

  it("a merge request's title becomes its builds' title; an edit's user isn't its author", async () => {
    n += 1
    const build = await seedBuild(t.db, acme.project.id, {
      commitSha: `def${2000 + n}`,
      branch: 'feature',
      prNumber: 33,
      author: { login: 'ci-pusher' },
    })
    await deliver('Merge Request Hook', {
      user: { id: 1, username: 'editor' },
      project,
      object_attributes: {
        iid: 33,
        action: 'update',
        title: 'New menu',
        author_id: 2,
        updated_at: '2026-05-01 10:05:00 UTC',
      },
      changes: { title: { previous: 'Menu', current: 'New menu' } },
    })
    expect(await getBuild(t.db, build.id)).toMatchObject({
      prTitle: 'New menu',
      prTitleUpdatedAt: new Date('2026-05-01T10:05:00Z'),
      authorLogin: 'ci-pusher',
    })
  })

  it('ignores merge request updates and repositories nobody linked', async () => {
    n += 1
    const build = await seedBuild(t.db, acme.project.id, {
      commitSha: `abc${3000 + n}`,
      branch: 'feature',
      prNumber: 32,
      author: { login: 'ci-pusher' },
    })
    const attrs = { iid: 32, action: 'update', author_id: 1 }
    await deliver('Merge Request Hook', {
      user: { id: 1, username: 'x' },
      project,
      object_attributes: attrs,
    })
    await deliver('Merge Request Hook', {
      user: { id: 1, username: 'x' },
      project: { ...project, path_with_namespace: 'other/repo' },
      object_attributes: { ...attrs, action: 'open' },
    })
    expect(await getBuild(t.db, build.id)).toMatchObject({ authorLogin: 'ci-pusher' })
  })

  it('approves from a note by a linked member, answers with a thumbs up, once per delivery', async () => {
    const build = await changedBuild(40)
    const first = await deliver('Note Hook', note(40, '/circi approve'), { uuid: 'same' })
    expect(first.statusCode).toBe(200)
    expect(await reviewState(build.id)).toBe('approved')
    expect(sent.at(-1)).toBe('react acme/tools/web!40 555 thumbsup tok')
    expect((await listBuildReviews(t.db, build.id))[0]).toMatchObject({ source: 'gitlab-comment' })
    // The comment on the pull request follows the decision: a notice for the approved state.
    const notices = await t.db.select().from(schema.jobs).where(eq(schema.jobs.queue, 'git-notify'))
    expect(
      notices.some((j) => j.payload.buildId === build.id && j.dedupeKey?.endsWith(':approved')),
    ).toBe(true)
    expect(
      (await deliver('Note Hook', note(40, '/circi approve'), { uuid: 'same' })).json(),
    ).toMatchObject({
      duplicate: true,
    })
  })

  it('says that re-running a decided build needs a new decision', async () => {
    await changedBuild(70)
    await deliver('Note Hook', note(70, '/circi approve'))
    // Another comment: a command counts once per comment.
    await deliver('Note Hook', note(70, '/circi rerun', GITLAB_ID, { id: 556 }))
    expect(sent.at(-1)).toMatch(/^reply 70: .*need a new one.*queue again/)
  })

  it('rejects, and ignores notes that are not commands, edits, and notes on other things', async () => {
    const build = await changedBuild(41)
    const before = sent.length
    await deliver('Note Hook', note(41, 'looks fine to me'))
    await deliver('Note Hook', note(41, '/circi reject', GITLAB_ID, { action: 'update' }))
    await deliver('Note Hook', note(41, '/circi reject', GITLAB_ID, { noteable_type: 'Issue' }))
    expect(await reviewState(build.id)).toBe('pending')
    expect(sent).toHaveLength(before)
    await deliver('Note Hook', note(41, '/circi reject'))
    expect(await reviewState(build.id)).toBe('rejected')
  })

  it('tells someone who is not linked how to link, and changes nothing', async () => {
    const build = await changedBuild(42)
    await deliver('Note Hook', note(42, '/circi approve', '999'))
    expect(await reviewState(build.id)).toBe('pending')
    expect(sent.at(-1)).toMatch(/^reply 42: .*Sign in at https:\/\/ci\.acme\.io with GitLab/)
  })

  it('thumbs down for a command that applies to nothing, and says why', async () => {
    await deliver('Note Hook', note(99, '/circi approve'))
    expect(sent.slice(-2)).toEqual([
      'react acme/tools/web!99 555 thumbsdown tok',
      "reply 99: There's no CirCI build for this pull request yet. Reply again once your tests have uploaded screenshots.",
    ])
  })

  it('approves a no-change build that awaits approval, and explains when none does', async () => {
    const idle = await noChanges(60)
    await deliver('Note Hook', note(60, '/circi approve'))
    expect(sent.at(-1)).toBe(
      "reply 60: Nothing to approve: the latest build has no visual changes, and this project doesn't require approval.",
    )
    expect(await reviewState(idle.id)).toBe('pending')
    await noChanges(61, 'processing')
    await deliver('Note Hook', note(61, '/circi approve'))
    expect(sent.at(-1)).toBe(
      'reply 61: The latest build is still processing. Reply `/circi approve` again when its check finishes.',
    )
    await manual(true)
    try {
      const waiting = await noChanges(62)
      await deliver('Note Hook', note(62, '/circi approve'))
      expect(await reviewState(waiting.id)).toBe('approved')
      expect(sent.at(-1)).toBe('react acme/tools/web!62 555 thumbsup tok')
    } finally {
      await manual(false)
    }
  })
})

const send = (url: string, token: string) => deliver('Note Hook', note(1, 'hello'), { url, token })

describe("an integration's own webhook address", () => {
  it('needs the secret of that integration, not of the shared address or of another one', async () => {
    const globex = await otherWorkspace('gitlab.example.com#8')
    expect(globex.secret).not.toBe(integration.secret)
    expect((await send(`/webhooks/gitlab/${integration.id}`, SECRET)).statusCode).toBe(401)
    expect((await send(`/webhooks/gitlab/${integration.id}`, globex.secret)).statusCode).toBe(401)
    expect(
      (await send(`/api/integrations/gitlab/webhook/${globex.id}`, globex.secret)).statusCode,
    ).toBe(200)
    const unknown = '00000000-0000-4000-8000-000000000000'
    expect((await send(`/webhooks/gitlab/${unknown}`, SECRET)).statusCode).toBe(401)
    expect((await send(`/webhooks/github/${unknown}`, SECRET)).statusCode).toBe(404)
  })

  it('touches only the projects of that integration', async () => {
    const globex = await otherWorkspace('gitlab.example.com#9')
    const build = await changedBuild(70)
    const res = await deliver('Note Hook', note(70, '/circi approve'), {
      url: `/webhooks/gitlab/${globex.id}`,
      token: globex.secret,
    })
    expect(res.statusCode).toBe(200)
    expect(await reviewState(build.id)).toBe('pending')
  })
})

/** Another workspace with a GitLab integration on the same host and a project of its own. */
async function otherWorkspace(externalId: string) {
  const tenant = await seedTenant(createTestAuth(t.db), t.db)
  await seedGitLink(t.db, tenant.project.id, {
    kind: 'gitlab',
    externalId,
    repoRef: `globex/${externalId.replace(/\W/g, '-')}`,
    encryptedCredentials: sealSecret(
      AUTH_SECRET,
      gitlabCredentials('https://gitlab.example.com', 'tok-2'),
    ),
  })
  return ownWebhook(tenant)
}

const shared = { url: '/webhooks/gitlab', token: SECRET }
const mapping = async () => {
  const [row] = await t.db
    .select()
    .from(schema.integrationProjects)
    .where(eq(schema.integrationProjects.projectId, acme.project.id))
  return row
}
const onlyShared = () =>
  t.db
    .update(schema.integrationProjects)
    .set({ ownWebhookAt: null, sharedWebhookAt: null })
    .where(eq(schema.integrationProjects.projectId, acme.project.id))
const noteOnGitlab = (mr: number, id: number, body: string, extra: object = {}) =>
  onGitlab.set(`acme/tools/web!${mr}/${id}`, {
    id,
    body,
    system: false,
    created_at: new Date().toISOString(),
    author: { id: Number(GITLAB_ID), username: 'ann' },
    ...extra,
  })

/** A delivery to the shared address that says the owner approved merge request `mr` in note `id`. */
const reportApprove = (mr: number, id: number) =>
  deliver('Note Hook', note(mr, '/circi approve', GITLAB_ID, { id }), shared)

const reportOpened = () =>
  deliver(
    'Merge Request Hook',
    {
      user: { id: 1, username: 'someone' },
      project,
      object_attributes: { iid: 83, action: 'open', author_id: 1 },
    },
    shared,
  )

const deliver84 = () =>
  deliver('Note Hook', note(84, '/circi approve', GITLAB_ID, { id: 840 }), {
    ...shared,
    uuid: 'retry-84',
  })

describe('the webhook address all GitLab integrations shared', () => {
  it('still approves for a webhook set up with it, from the note GitLab has', async () => {
    await onlyShared()
    const build = await changedBuild(80)
    noteOnGitlab(80, 800, '/circi approve')
    const res = await deliver(
      'Note Hook',
      note(80, '/circi approve', GITLAB_ID, { id: 800 }),
      shared,
    )
    expect(res.statusCode).toBe(200)
    expect(await reviewState(build.id)).toBe('approved')
    expect(await mapping()).toMatchObject({
      ownWebhookAt: null,
      sharedWebhookAt: expect.any(Date),
    })
  })

  it('acts on the note as GitLab has it', async () => {
    await onlyShared()
    const build = await changedBuild(81)
    // No such note.
    await reportApprove(81, 810)
    // A note that says something else, one by somebody else, a system note, and an old one.
    noteOnGitlab(81, 811, 'looks fine to me')
    await reportApprove(81, 811)
    noteOnGitlab(81, 812, '/circi approve', { author: { id: 999, username: 'bob' } })
    await reportApprove(81, 812)
    noteOnGitlab(81, 813, '/circi approve', { system: true })
    await reportApprove(81, 813)
    noteOnGitlab(81, 814, '/circi approve', { created_at: '2026-01-01T00:00:00Z' })
    await reportApprove(81, 814)
    expect(await reviewState(build.id)).toBe('pending')
    // A command that differs: GitLab's counts.
    noteOnGitlab(81, 815, '/circi reject')
    await reportApprove(81, 815)
    expect(await reviewState(build.id)).toBe('rejected')
  })

  it('asks for the delivery again while GitLab cannot be read', async () => {
    await onlyShared()
    const build = await changedBuild(84)
    gitlabDown = true
    expect((await deliver84()).statusCode).toBe(503)
    gitlabDown = false
    noteOnGitlab(84, 840, '/circi approve')
    expect((await deliver84()).statusCode).toBe(200)
    expect(await reviewState(build.id)).toBe('approved')
  })

  it('marks the integration when GitLab refuses to be read', async () => {
    await onlyShared()
    gitlabRefuses = true
    const res = await reportApprove(85, 850)
    gitlabRefuses = false
    expect(res.statusCode).toBe(200)
    const [row] = await t.db
      .select()
      .from(schema.integrations)
      .where(eq(schema.integrations.id, integration.id))
    expect(row).toMatchObject({
      needsAttention: true,
      needsAttentionReason: expect.stringContaining('403'),
    })
  })

  it('counts a command once, however many deliveries report it', async () => {
    await onlyShared()
    const first = await changedBuild(82)
    noteOnGitlab(82, 820, '/circi approve')
    await reportApprove(82, 820)
    expect(await reviewState(first.id)).toBe('approved')
    const second = await changedBuild(82)
    await reportApprove(82, 820)
    expect(await reviewState(second.id)).toBe('pending')
  })

  it("takes a merge request's author from GitLab", async () => {
    await onlyShared()
    n += 1
    const build = await seedBuild(t.db, acme.project.id, {
      commitSha: `def${2000 + n}`,
      branch: 'feature',
      prNumber: 83,
      author: { login: 'ci-pusher' },
    })
    await reportOpened()
    expect(await getBuild(t.db, build.id)).toMatchObject({ authorLogin: 'ci-pusher' })
    onGitlab.set('acme/tools/web!83', {
      iid: 83,
      title: 'As GitLab has it',
      updated_at: '2026-05-01T10:05:00.123Z',
      author: { id: Number(GITLAB_ID), username: 'ann' },
    })
    await reportOpened()
    expect(await getBuild(t.db, build.id)).toMatchObject({
      authorLogin: 'ann',
      prTitle: 'As GitLab has it',
      prTitleUpdatedAt: new Date('2026-05-01T10:05:00Z'),
    })
  })

  it("no longer speaks for a repository once the integration's own address is in use", async () => {
    await onlyShared()
    const build = await changedBuild(84)
    await deliver('Note Hook', note(99, '/circi approve', GITLAB_ID, { id: 840 }))
    expect((await mapping())?.ownWebhookAt).toBeInstanceOf(Date)
    noteOnGitlab(84, 841, '/circi approve')
    await deliver('Note Hook', note(84, '/circi approve', GITLAB_ID, { id: 841 }), shared)
    expect(await reviewState(build.id)).toBe('pending')
  })
})
