import { utimes } from 'node:fs/promises'
import { join } from 'node:path'

import type { upload } from '@circi/cli'
import { describe, expect, it } from 'vitest'

import { CirciReporter } from '#src/reporter.ts'

import { useTempRoot } from './support/temp-root.ts'

const tmp = useTempRoot()
const { touch } = tmp

describe('CirciReporter', () => {
  const result = { exitCode: 0 } as const
  const quiet = { log: () => {} }

  it('uploads what it finds as one build named for the run, with its shard', async () => {
    await touch('.circi/screenshots/vitest/a.png')
    const seen: upload.Options[] = []
    const reporter = new CirciReporter({
      apiUrl: 'https://ci.acme.io',
      token: 'circi_x',
      name: 'vitest-chromium',
      root: tmp.root(),
      shard: { index: 1, total: 3 },
      uploadImpl: async (o) => {
        seen.push(o)
        return result
      },
      ...quiet,
    })
    await reporter.onTestRunEnd([], [], 'passed')
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({
      apiUrl: 'https://ci.acme.io',
      token: 'circi_x',
      name: 'vitest-chromium',
      shard: { index: 1, total: 3 },
      wait: false,
    })
  })

  it('does nothing without credentials or without pictures, and never breaks the test run', async () => {
    let called = 0
    const upload = async () => {
      called += 1
      return result
    }
    delete process.env.CIRCI_TOKEN
    await new CirciReporter({
      apiUrl: 'https://x',
      root: tmp.root(),
      uploadImpl: upload,
      ...quiet,
    }).onTestRunEnd([], [], 'passed')
    await new CirciReporter({
      apiUrl: 'https://x',
      token: 't',
      root: tmp.root(),
      collectImpl: async () => [],
      uploadImpl: upload,
      ...quiet,
    }).onTestRunEnd([], [], 'passed')
    expect(called).toBe(0)

    await touch('.circi/screenshots/vitest/a.png')
    const lines: string[] = []
    const failing = new CirciReporter({
      apiUrl: 'https://x',
      token: 't',
      root: tmp.root(),
      uploadImpl: async () => {
        throw new Error('server down')
      },
      log: (l) => void lines.push(l),
    })
    const before = process.exitCode
    await failing.onTestRunEnd([], [], 'passed')
    expect(lines.join('\n')).toContain('server down')
    expect(process.exitCode).toBe(before)
  })

  it('looks in the root Vitest reports, not the directory the run was started from', async () => {
    // The plugin saves under the Vitest project's root; `vitest --root x` or a run from a
    // subfolder must still find those pictures.
    await touch('.circi/screenshots/vitest/button/primary.png')
    const staged: string[] = []
    const reporter = new CirciReporter({
      apiUrl: 'https://x',
      token: 't',
      uploadImpl: async (o) => {
        const { readdir } = await import('node:fs/promises')
        staged.push(...(await readdir(`${o.dir}/button`)))
        return result
      },
      ...quiet,
    })
    reporter.onInit({ config: { root: tmp.root() } })
    await reporter.onTestRunEnd([], [], 'passed')
    expect(staged).toEqual(['primary.png'])
  })

  it('uploads nothing after a failed or interrupted run, unless uploadOnFailure is set', async () => {
    await touch('.circi/screenshots/vitest/a.png')
    let uploads = 0
    const end = async (reason: string, errors: unknown[] = [], uploadOnFailure = false) => {
      const reporter = new CirciReporter({
        apiUrl: 'https://x',
        token: 't',
        root: tmp.root(),
        uploadOnFailure,
        uploadImpl: async () => {
          uploads += 1
          return result
        },
        ...quiet,
      })
      await reporter.onTestRunEnd([], errors, reason)
    }
    await end('failed')
    await end('interrupted')
    // Vitest calls a run "passed" that fails only on an unhandled rejection.
    await end('passed', [new Error('unhandled')])
    expect(uploads).toBe(0)
    await end('failed', [], true)
    expect(uploads).toBe(1)
  })

  it("says when images of the user's in its folder are uploaded too", async () => {
    await touch('.circi/screenshots/vitest/logo.png')
    const before = new Date(Date.now() - 60_000)
    await utimes(join(tmp.root(), '.circi/screenshots/vitest/logo.png'), before, before)
    const lines: string[] = []
    const reporter = new CirciReporter({
      ...quiet,
      apiUrl: 'https://x',
      token: 't',
      uploadImpl: () => Promise.resolve({ exitCode: 0 }),
      log: (line) => void lines.push(line),
    })
    reporter.onInit({ config: { root: tmp.root() } })
    await reporter.onTestRunEnd([], [], 'passed')
    expect(lines.join()).toMatch(/1 image in the folder isn't from this run.*screenshots.vitest/)
  })

  it('with clean, starts from an empty folder so only this run is uploaded', async () => {
    await touch('.circi/screenshots/vitest/old.test.ts/stale.png')
    const names: string[] = []
    const reporter = new CirciReporter({
      apiUrl: 'https://x',
      token: 't',
      clean: true,
      collectImpl: async (o) => {
        const { collectDirectory } = await import('#src/collect.ts')
        names.push(
          ...(await collectDirectory(`${o.root}/.circi/screenshots/vitest`)).map((c) => c.name),
        )
        return []
      },
      ...quiet,
    })
    reporter.onInit({ config: { root: tmp.root() } })
    await touch('.circi/screenshots/vitest/old.test.ts/fresh.png')
    await reporter.onTestRunEnd([], [], 'passed')
    // The folder was emptied at init, before the fresh capture was written; stale is gone.
    expect(names).toEqual(['old.test.ts/fresh'])
  })
})
