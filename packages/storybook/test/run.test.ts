import { ChildProcess } from 'node:child_process'
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { errorLine, UsageError } from '@circi/cli'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { buildStorybook, tally, uploadStorybook } from '#src/run.ts'

let cwd = ''
beforeAll(async () => {
  cwd = await mkdtemp(join(tmpdir(), 'circi-storybook-run-'))
  await mkdir(join(cwd, 'no-index'))
  await mkdir(join(cwd, 'empty-index'))
  await writeFile(join(cwd, 'empty-index/index.json'), '{"v":5,"entries":{}}')
})
afterAll(async () => {
  await rm(cwd, { recursive: true, force: true })
})

describe('uploadStorybook, before a browser is needed', () => {
  const quiet = { log: () => {} }

  it('stops with one actionable line when there is no built Storybook', async () => {
    const run = uploadStorybook({ cwd, staticDir: 'no-such-folder', ...quiet })
    await expect(run).rejects.toThrow(UsageError)
    await expect(run).rejects.toThrow(
      /^No built Storybook at .*no-such-folder\. Run storybook build/,
    )
  })

  it('says what is missing from a folder that is not a build, or has no stories', async () => {
    await expect(uploadStorybook({ cwd, staticDir: 'no-index', ...quiet })).rejects.toThrow(
      /no-index.* has no index\.json.*Is it the output of storybook build\?/,
    )
    await expect(uploadStorybook({ cwd, staticDir: 'empty-index', ...quiet })).rejects.toThrow(
      /has no stories/,
    )
  })

  it('refuses options that make no sense, from flags as from the config', async () => {
    await expect(uploadStorybook({ cwd, concurrency: 0, ...quiet })).rejects.toThrow(
      /concurrency must be 1 or more/,
    )
    await expect(uploadStorybook({ cwd, viewports: ['wide'], ...quiet })).rejects.toThrow(
      /must look like 1280x720/,
    )
  })
})

describe('uploadStorybook with clean', () => {
  it("removes the screenshots of earlier runs from its folder, and none of the user's files", async () => {
    const entry = { type: 'story', id: 'a--b', title: 'A', name: 'B' }
    await mkdir(join(cwd, 'one-story'))
    await writeFile(
      join(cwd, 'one-story/index.json'),
      JSON.stringify({ v: 5, entries: { 'a--b': entry } }),
    )
    const folder = join(cwd, 'mine/storybook')
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'helper.ts'), 'x')
    await writeFile(join(folder, 'logo.png'), 'x')
    await writeFile(join(folder, 'old.png'), 'x')
    await writeFile(join(folder, 'old.png.json'), '{"storyId":"old--one"}')
    // The second shard of a single story has nothing to screenshot, so no browser is needed.
    const shard = { index: 1, total: 2 }
    const given = { cwd, staticDir: 'one-story', dir: 'mine', clean: true, shard, env: {} }
    await uploadStorybook({ ...given, log: () => {} })
    expect((await readdir(folder)).toSorted()).toEqual(['helper.ts', 'logo.png'])
  })
})

describe('tally', () => {
  it('counts a story that skips itself once, however many browsers skip it', () => {
    const stories = [{ id: 'a' }, { id: 'b' }]
    const chromium = [[], [{ name: 'b' }]]
    const firefox = [[], [{ name: 'b' }]]
    expect(tally(stories, [chromium, firefox])).toEqual({ screenshots: 2, skipped: 1 })
  })

  it('counts neither a skipped story nor a failed one as a screenshot', () => {
    expect(tally([{ id: 'a' }, { id: 'b' }], [[undefined, []]])).toEqual({
      screenshots: 0,
      skipped: 1,
    })
  })
})

describe('buildStorybook', () => {
  type Spawn = NonNullable<Parameters<typeof buildStorybook>[3]>

  /** A fake `spawn`: records the call and "exits" with `code` right after. */
  function fakeSpawn(code: number) {
    const calls: { command: string; args: string[]; opts: object }[] = []
    const spawnImpl: Spawn = (command, args, opts) => {
      calls.push({ command, args, opts })
      const child = new ChildProcess()
      queueMicrotask(() => child.emit('close', code))
      return child
    }
    return { calls, spawnImpl }
  }

  it("runs the project's own storybook with this Node: Windows can't start its .cmd", async () => {
    const root = join(cwd, 'app')
    const installed = join(root, 'node_modules/storybook')
    await mkdir(installed, { recursive: true })
    await writeFile(
      join(installed, 'package.json'),
      JSON.stringify({ name: 'storybook', bin: './dist/bin/dispatcher.js' }),
    )
    const { calls, spawnImpl } = fakeSpawn(0)
    await buildStorybook({ root, staticDir: '/out' }, undefined, () => {}, spawnImpl)
    expect(calls[0]?.command).toBe(process.execPath)
    const [script, ...args] = calls[0]?.args ?? []
    // The real path: a package manager may link the folder.
    expect(script).toBe(join(await realpath(installed), 'dist/bin/dispatcher.js'))
    expect(args).toEqual(['build', '--output-dir', '/out'])
  })

  it('leaves finding it to npx when the package names no script, from the root', async () => {
    const root = join(cwd, 'no-script')
    // Found, but without a command: an empty folder would find this repository's own Storybook.
    await mkdir(join(root, 'node_modules/storybook'), { recursive: true })
    await writeFile(join(root, 'node_modules/storybook/package.json'), '{"name":"storybook"}')
    const { calls, spawnImpl } = fakeSpawn(0)
    const lines: string[] = []
    await buildStorybook(
      { root, staticDir: '/work/app/out' },
      'config',
      (l) => lines.push(l),
      spawnImpl,
    )
    expect(calls).toHaveLength(1)
    expect(calls[0]?.args).toEqual([
      '--no-install',
      'storybook',
      'build',
      '--output-dir',
      '/work/app/out',
      '--config-dir',
      'config',
    ])
    expect(calls[0]?.opts).toMatchObject({ cwd: root })
    expect(lines).toEqual(['[circi] storybook build → /work/app/out'])
  })

  it('fails with one line when the build does', async () => {
    const { spawnImpl } = fakeSpawn(1)
    const run = buildStorybook({ root: '/w', staticDir: '/w/o' }, undefined, () => {}, spawnImpl)
    await expect(run).rejects.toThrow('storybook build failed (exit code 1)')
    const err: unknown = await run.catch((caught: unknown) => caught)
    expect(errorLine(err)).not.toContain('\n')
  })
})
