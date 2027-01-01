import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { buildContext } from '#src/context.ts'
import type { gitRunner } from '#src/git.ts'

let dir = ''
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'circi-context-'))
  await writeFile(join(dir, 'event.json'), JSON.stringify({ issue: { number: 7 } }))
})
afterAll(() => rm(dir, { recursive: true, force: true }))

/** A checkout with this commit and branch (`HEAD` when detached). */
const checkout = (sha: string, branch: string): gitRunner.Runner => ({
  run: async () => `${sha}\n${branch}`,
})

/** A job that a comment started, on the default branch's latest commit. */
const env = () => ({
  GITHUB_ACTIONS: 'true',
  GITHUB_EVENT_NAME: 'issue_comment',
  GITHUB_EVENT_PATH: join(dir, 'event.json'),
  GITHUB_SHA: 'main0000',
  GITHUB_REF_TYPE: 'branch',
  GITHUB_REF_NAME: 'main',
})

describe('buildContext on a commit the event only borrowed', () => {
  it('never takes the default branch from the checkout', async () => {
    const ctx = await buildContext(env(), checkout('main0000', 'main'))
    expect(ctx.commitSha).toBe('main0000')
    expect(ctx.branch).toBeUndefined()
    expect(ctx).not.toHaveProperty('borrowed')
  })

  it('takes the commit and branch the job checked out itself', async () => {
    const ctx = await buildContext(env(), checkout('feedface1', 'fix'))
    expect(ctx).toMatchObject({ commitSha: 'feedface1', branch: 'fix' })
  })

  it('believes CIRCI_BRANCH, the default branch included', async () => {
    const named = { ...env(), CIRCI_BRANCH: 'main' }
    expect((await buildContext(named, checkout('main0000', 'main'))).branch).toBe('main')
  })
})
