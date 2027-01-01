import { describe, expect, it } from 'vitest'

import { circi } from '#src/plugin.ts'
import { CirciReporter } from '#src/reporter.ts'

interface Config {
  test?: {
    reporters?: unknown
    setupFiles?: string | string[]
    provide?: Record<string, unknown>
  }
}

function applied(plugin: ReturnType<typeof circi>, config: Config = {}): Config {
  plugin.config(config)
  return config
}

describe('circi()', () => {
  it('adds one reporter beside the default one, and the browser setup file', async () => {
    const config = applied(circi({ name: 'vitest-chromium' }))
    expect(config.test?.reporters).toHaveLength(2)
    expect(config.test?.reporters).toEqual(['default', expect.any(CirciReporter)])
    expect(config.test?.setupFiles).toEqual([expect.stringMatching(/setup\.(ts|mjs)$/)])
  })

  it('keeps the reporters and setup files a config already has', async () => {
    const config = applied(circi(), {
      test: { reporters: ['verbose'], setupFiles: './setup.ts' },
    })
    expect(config.test?.reporters).toEqual(['verbose', expect.any(CirciReporter)])
    expect(config.test?.setupFiles).toEqual([
      './setup.ts',
      expect.stringMatching(/setup\.(ts|mjs)$/),
    ])
  })

  it('registers its reporter once however many projects inherit the plugin', async () => {
    const plugin = circi()
    const shared: Config = { test: { reporters: ['default'] } }
    applied(plugin, shared)
    applied(plugin, shared)
    expect(shared.test?.reporters).toHaveLength(2)
  })

  it('does not compare locally unless asked, and tells the browser which', async () => {
    const off = applied(circi())
    expect(off.test?.provide?.['circi:screenshots']).toEqual({
      local: false,
      dir: '.circi/screenshots/vitest',
    })
    const on = applied(circi({ local: true, dir: 'shots' }))
    expect(on.test?.provide?.['circi:screenshots']).toEqual({ local: true, dir: 'shots/vitest' })
  })
})

/** A run whose (root) config is resolved: `reporters` as the flags and the config left them. */
function resolvedRun(reporters: unknown[], root = '/repo') {
  const vitest = { config: { root, reporters } }
  let count = 0
  return {
    vitest,
    reporters,
    /** Vitest's call for one project that has the plugin; returns what its browser was told. */
    async project(plugin: ReturnType<typeof circi>, browser = true) {
      const provided: unknown[] = []
      const file = (count += 1)
      await plugin.configureVitest({
        vitest,
        project: {
          name: `p${file}`,
          // Each project its own files, so their screenshots never share a name.
          globTestFiles: () => Promise.resolve({ testFiles: [`/repo/p${file}/a.test.ts`] }),
          config: { root: `/repo/p${file}`, browser: { enabled: browser, name: 'chromium' } },
          provide: (_key, value) => void provided.push(value),
        },
      })
      return provided.at(-1)
    },
  }
}

const isOurs = (reporter: unknown) => reporter instanceof CirciReporter

describe('circi() once the run is resolved', () => {
  it('adds its reporter when --reporter dropped it, once for every project', async () => {
    const run = resolvedRun([['junit', {}]])
    // Each project that extends the root evaluates its config, and so the plugin, again.
    await run.project(circi({ name: 'web' }))
    await run.project(circi({ name: 'web' }))
    expect(run.reporters.filter(isOurs)).toHaveLength(1)
    expect(run.reporters).toHaveLength(2)
  })

  it("keeps the one the root's config registered", async () => {
    const config = applied(circi(), { test: { reporters: 'verbose' } })
    const reporters = config.test?.reporters
    if (!Array.isArray(reporters)) throw new Error('expected a list')
    expect(reporters[0]).toBe('verbose')
    const run = resolvedRun(reporters)
    await run.project(circi())
    expect(run.reporters.filter(isOurs)).toHaveLength(1)
  })

  it('writes every project under one folder of the run, and another build elsewhere', async () => {
    const run = resolvedRun([])
    const dir = '/repo/.circi/screenshots/vitest'
    const ignoreCase = process.platform === 'darwin' || process.platform === 'win32'
    const vitest = { local: false, dir, root: '/repo', suffix: '', ignoreCase }
    expect(await run.project(circi())).toEqual(vitest)
    expect(await run.project(circi())).toEqual(vitest)
    expect(await run.project(circi({ name: 'admin' }))).toEqual({
      ...vitest,
      dir: '/repo/.circi/screenshots/vitest-admin',
    })
    expect(run.reporters.filter(isOurs)).toHaveLength(2)
  })

  it('with wait, fails for a browser project that captured nothing, not for a run without one', async () => {
    const before = process.exitCode
    const options = { wait: true, apiUrl: 'https://x', token: 't', log: () => {} }
    const end = async (plugin: ReturnType<typeof circi>, browser: boolean) => {
      const run = resolvedRun([], '/nowhere/at-all')
      await run.project(plugin, browser)
      const reporter = run.reporters.find((r) => r instanceof CirciReporter)
      reporter?.onInit(run.vitest)
      await reporter?.onTestRunEnd([], [], 'passed')
      const code = process.exitCode
      process.exitCode = before
      return code
    }
    // `vitest --project unit`: nothing in it could take a screenshot.
    expect(await end(circi(options), false)).toBe(before)
    expect(await end(circi(options), true)).toBe(1)
  })

  it("writes where the config's own CirciReporter reads, and leaves the upload to it", async () => {
    const listed = new CirciReporter({ root: '/repo/p1' })
    const config = applied(circi(), { test: { reporters: [listed] } })
    const run = resolvedRun(Array.isArray(config.test?.reporters) ? config.test.reporters : [])
    expect(await run.project(circi())).toMatchObject({
      dir: '/repo/p1/.circi/screenshots/vitest',
      root: '/repo/p1',
    })
    expect(run.reporters.filter(isOurs)).toEqual([listed])
    // It isn't about this project, which so uploads its own.
    expect(await run.project(circi())).toMatchObject({ root: '/repo' })
    expect(run.reporters.filter(isOurs)).toHaveLength(2)
  })
})
