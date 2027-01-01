import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'

import { FakeCirci } from '@circi/testing/hosts'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

/**
 * The `circi()` plugin against real Vitest browser mode (headless Chromium), on the project in
 * `fixtures/basic`: no references exist and no CirCI server is configured, so what is checked is
 * what a test run leaves on disk and whether the run passes.
 */
const run = promisify(execFile)
const PACKAGE = join(import.meta.dirname, '..')
const VITEST_BIN = join(PACKAGE, 'node_modules/vitest/vitest.mjs')

/** What a failed child process printed (`execFile`'s error carries both streams). */
function outputOf(err: unknown): string {
  if (typeof err !== 'object' || err === null) return String(err)
  const streams = [Reflect.get(err, 'stdout'), Reflect.get(err, 'stderr')]
  return streams.filter((s) => typeof s === 'string').join('')
}

interface Outcome {
  passed: boolean
  output: string
}

/** Nothing for a run that passed, else the end of what it printed, so a failure shows why. */
function failureOf(outcome: Outcome): string {
  return outcome.passed ? '' : outcome.output.slice(-1500) || 'failed without a word'
}

/** The fixture project's own copy per describe, so runs never share references. */
function useFixture(name: 'basic' | 'monorepo' = 'basic') {
  let dir = ''
  beforeAll(async () => {
    dir = await mkdtemp(join(PACKAGE, 'test/fixtures/.run-'))
    await cp(join(PACKAGE, 'test/fixtures', name), dir, { recursive: true })
  })
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  return {
    dir: () => dir,
    async vitest(
      env: Record<string, string> = {},
      config?: string,
      args: string[] = [],
    ): Promise<Outcome> {
      // Not the surrounding test run's own state: that would make this a nested run.
      const base = Object.fromEntries(
        Object.entries(process.env).filter(
          ([k]) => !/^(VITEST|CI$|CIRCI_|NODE_ENV|GITHUB_|GITLAB_|CIRCLE)/.test(k),
        ),
      )
      try {
        const { stdout, stderr } = await run(
          process.execPath,
          [VITEST_BIN, 'run', ...(config ? ['--config', config] : []), ...args],
          {
            cwd: dir,
            env: { ...base, NO_COLOR: '1', ...env },
            timeout: 120_000,
          },
        )
        return { passed: true, output: stdout + stderr }
      } catch (err) {
        return { passed: false, output: outputOf(err) }
      }
    },
    async list(sub: string): Promise<string[]> {
      const entries = await readdir(join(dir, sub), { recursive: true }).catch(() => [])
      return entries.filter((e) => e.endsWith('.png')).toSorted()
    },
    read: (rel: string) => readFile(join(dir, rel)),
  }
}

// A real Vitest run starts Chromium; under a loaded machine (the whole Node project in parallel) it is slow.
const RUN_TIMEOUT = 400_000

const CAPTURES = ['shots.fixture.mjs/box.png', 'shots.fixture.mjs/card-renders-2.png']

describe('circi() with local: false (the default)', () => {
  const fixture = useFixture()

  it(
    'passes with no reference anywhere and leaves the captures for upload',
    { timeout: RUN_TIMEOUT },
    async () => {
      const first = await fixture.vitest()
      expect(failureOf(first)).toBe('')
      // `.circi/screenshots/vitest/<test file>/<name>.png`; the unnamed call is `<describe> <test> <n>`.
      expect(await fixture.list('.circi/screenshots/vitest')).toEqual(CAPTURES)
      // Nothing is stored locally.
      expect(await fixture.list('__screenshots__')).toEqual([])
      expect(await fixture.list('.vitest')).toEqual([])
    },
  )

  it(
    'passes again, with the same names, even when the pixels changed',
    { timeout: RUN_TIMEOUT },
    async () => {
      const before = await fixture.read('.circi/screenshots/vitest/shots.fixture.mjs/box.png')
      const second = await fixture.vitest({ VITE_FIXTURE_COLOR: 'blue' })
      expect(failureOf(second)).toBe('')
      expect(await fixture.list('.circi/screenshots/vitest')).toEqual(CAPTURES)
      expect(
        (await fixture.read('.circi/screenshots/vitest/shots.fixture.mjs/box.png')).equals(before),
      ).toBe(false)
      expect(await fixture.list('__screenshots__')).toEqual([])
    },
  )
})

describe('circi() as published', () => {
  const fixture = useFixture()

  it(
    'works from the built package: its setup file is in dist and loads in the browser',
    { timeout: RUN_TIMEOUT },
    async () => {
      const outcome = await fixture.vitest({}, 'vitest.dist.config.ts')
      expect(failureOf(outcome)).toBe('')
      expect(await fixture.list('.circi/screenshots/vitest')).toEqual(CAPTURES)
    },
  )
})

describe('circi() with local: true', () => {
  const fixture = useFixture()
  const env = { FIXTURE_LOCAL: '1' }

  it(
    'is stock Vitest: a missing reference fails the run once, and is saved',
    { timeout: RUN_TIMEOUT },
    async () => {
      // One missing reference per run: Vitest stops the test at the first.
      const first = await fixture.vitest(env)
      expect(first.passed).toBe(false)
      expect(first.output).toContain('No existing reference screenshot found')
      expect(await fixture.list('__screenshots__')).toEqual([
        expect.stringMatching(/^shots\.fixture\.mjs\/box-chromium-\w+\.png$/),
      ])
      const second = await fixture.vitest(env)
      expect(second.passed).toBe(false)
      const third = await fixture.vitest(env)
      expect(failureOf(third)).toBe('')
      expect(await fixture.list('.circi/screenshots/vitest')).toEqual(CAPTURES)
    },
  )

  it(
    'fails on a real change, and still produces the capture',
    { timeout: RUN_TIMEOUT },
    async () => {
      const changed = await fixture.vitest({ ...env, VITE_FIXTURE_COLOR: 'blue' })
      expect(changed.passed).toBe(false)
      expect(changed.output).toContain('does not match the stored reference')
      expect(await fixture.list('.circi/screenshots/vitest')).toContain('shots.fixture.mjs/box.png')
    },
  )
})

describe('circi() hosting the HTML report', () => {
  const fixture = useFixture()
  const ci = { CIRCI_COMMIT: 'd'.repeat(40), CIRCI_BRANCH: 'main' }

  it(
    "uploads the report Vitest's html reporter wrote, after it was written, as a vitest-report site",
    { timeout: RUN_TIMEOUT },
    async () => {
      const fake = await new FakeCirci().start()
      try {
        // No `reporters` in the fixture's config: the plugin adds the html reporter itself.
        const outcome = await fixture.vitest({
          FIXTURE_SITE: '1',
          CIRCI_API_URL: fake.url,
          CIRCI_TOKEN: 'circi_t',
          ...ci,
        })
        expect(failureOf(outcome)).toBe('')
        // The screenshots went up first, then the site.
        const paths = fake.requests.map((r) => `${r.method} ${r.path.split('?')[0]}`)
        expect(paths.indexOf('POST /v1/sites')).toBeGreaterThan(
          paths.indexOf('POST /v1/builds/b1/finalize'),
        )
        const [site] = fake.to('/v1/sites?')
        const query = Object.fromEntries(new URL(`http://x${site?.path}`).searchParams)
        expect(query).toMatchObject({ name: 'vitest-report', kind: 'vitest-report' })
        // The archive holds the whole report as it was when it finished: the page and its data.
        const archive = gunzipSync(site?.body ?? Buffer.alloc(0)).toString('latin1')
        expect(archive.includes('index.html')).toBe(true)
        expect(archive.includes('html.meta.json.gz')).toBe(true)
      } finally {
        await fake.stop()
      }
    },
  )

  it('uploads no site unless asked', { timeout: RUN_TIMEOUT }, async () => {
    const fake = await new FakeCirci().start()
    try {
      const outcome = await fixture.vitest({
        CIRCI_API_URL: fake.url,
        CIRCI_TOKEN: 'circi_t',
        ...ci,
      })
      expect(outcome.passed).toBe(true)
      expect(fake.to('/v1/builds/b1/finalize')).toHaveLength(1)
      expect(fake.to('/v1/sites')).toHaveLength(0)
    } finally {
      await fake.stop()
    }
  })
})

/** The names of the screenshots each build was finalized with. */
function uploadedNames(fake: FakeCirci): string[][] {
  return fake.to('/v1/builds/b1/finalize').map((request) => {
    const { screenshots } = fake.json(request)
    if (!Array.isArray(screenshots)) return []
    return screenshots.flatMap((s: unknown) =>
      typeof s === 'object' && s !== null && 'name' in s && typeof s.name === 'string'
        ? [s.name]
        : [],
    )
  })
}

/** Runs `use` against a fake CirCI server, with the environment that points a run at it. */
async function withFake(
  use: (fake: FakeCirci, env: Record<string, string>) => Promise<void>,
  options?: ConstructorParameters<typeof FakeCirci>[0],
): Promise<void> {
  const fake = await new FakeCirci(options).start()
  try {
    await use(fake, {
      CIRCI_API_URL: fake.url,
      CIRCI_TOKEN: 'circi_t',
      CIRCI_COMMIT: 'd'.repeat(40),
      CIRCI_BRANCH: 'main',
    })
  } finally {
    await fake.stop()
  }
}

const BASIC_NAMES = ['shots.fixture.mjs/box', 'shots.fixture.mjs/card-renders-2']

describe('circi() uploads however Vitest is told to report', () => {
  const fixture = useFixture()

  it(
    'with --reporter on the command line, which replaces the reporters of the config',
    { timeout: RUN_TIMEOUT },
    async () => {
      await withFake(async (fake, env) => {
        const outcome = await fixture.vitest(env, undefined, [
          '--reporter=junit',
          '--outputFile=junit.xml',
        ])
        expect(failureOf(outcome)).toBe('')
        expect(uploadedNames(fake)).toEqual([BASIC_NAMES])
      })
    },
  )

  it('with reporters given as a string', { timeout: RUN_TIMEOUT }, async () => {
    await withFake(async (fake, env) => {
      const outcome = await fixture.vitest({ ...env, FIXTURE_REPORTERS: 'verbose' })
      expect(failureOf(outcome)).toBe('')
      expect(uploadedNames(fake)).toEqual([BASIC_NAMES])
      // The reporter the config asked for still reports.
      expect(outcome.output).toContain('card > renders')
    })
  })
})

describe('circi() with several browsers in one run', () => {
  const fixture = useFixture()

  it('keeps the screenshots of each', { timeout: RUN_TIMEOUT }, async () => {
    const outcome = await fixture.vitest({ FIXTURE_TWO_BROWSERS: '1' })
    expect(failureOf(outcome)).toBe('')
    expect(await fixture.list('.circi/screenshots/vitest')).toEqual([
      'shots.fixture.mjs/box.png',
      'shots.fixture.mjs/box@phone.png',
      'shots.fixture.mjs/card-renders-2.png',
      'shots.fixture.mjs/card-renders-2@phone.png',
    ])
  })
})

describe('circi() beside a CirciReporter of the config', () => {
  const fixture = useFixture()

  it('uploads one build, the reporter one', { timeout: RUN_TIMEOUT }, async () => {
    await withFake(async (fake, env) => {
      const outcome = await fixture.vitest({ ...env, FIXTURE_OWN_REPORTER: '1', FIXTURE_WAIT: '1' })
      expect(failureOf(outcome)).toBe('')
      expect(uploadedNames(fake)).toHaveLength(1)
      expect(outcome.output).not.toContain('no project of this run uses circi()')
    })
  })
})

describe('circi() beside a CirciReporter given as a path', () => {
  const fixture = useFixture()

  it('keeps its wait, and says what does not count', { timeout: RUN_TIMEOUT }, async () => {
    const args = ['--reporter=./path-reporter.mjs']
    const outcome = await fixture.vitest({ CI: 'true' }, undefined, args)
    expect(outcome.passed).toBe(false)
    expect(outcome.output).toContain('circi() uploads this run, not the CirciReporter')
    expect(outcome.output).toContain('wait is set, but there is no CirCI to ask')
  })
})

describe('circi() naming unnamed screenshots', () => {
  const fixture = useFixture()

  it('gives a retried test the names of its first try', { timeout: RUN_TIMEOUT }, async () => {
    const outcome = await fixture.vitest({ FIXTURE_INCLUDE: 'retry.fixture.mjs' })
    expect(failureOf(outcome)).toBe('')
    expect(await fixture.list('.circi/screenshots/vitest')).toEqual([
      'retry.fixture.mjs/flaky-1.png',
      'retry.fixture.mjs/flaky-2.png',
    ])
  })

  it(
    'keeps names in other scripts apart, and fails the test that would replace another one',
    { timeout: RUN_TIMEOUT },
    async () => {
      const outcome = await fixture.vitest({ FIXTURE_INCLUDE: 'names.fixture.mjs' })
      expect(outcome.passed).toBe(false)
      expect(outcome.output).toContain(
        'The screenshots "price: 5 1" and "price: $5 1" would both be saved as price-5-1.png',
      )
      expect(outcome.output).toMatch(/1 failed \| 3 passed/)
      expect(await fixture.list('.circi/screenshots/vitest')).toEqual([
        'names.fixture.mjs/price-5-1.png',
        'names.fixture.mjs/דף-הבית-1.png',
        'names.fixture.mjs/עמוד-הגדרות-1.png',
      ])
    },
  )
})

describe('circi() after a run that is no gate', () => {
  const fixture = useFixture()

  it('uploads nothing when a test failed', { timeout: RUN_TIMEOUT }, async () => {
    await withFake(async (fake, env) => {
      const outcome = await fixture.vitest({
        ...env,
        FIXTURE_INCLUDE: '{shots,failing}.fixture.mjs',
      })
      expect(outcome.passed).toBe(false)
      expect(outcome.output).toContain('[circi] nothing uploaded: tests failed')
      expect(fake.requests).toHaveLength(0)
    })
  })

  it(
    'with wait, fails when the server refuses the upload, or nothing was captured',
    { timeout: RUN_TIMEOUT },
    async () => {
      await withFake(
        async (_fake, env) => {
          const refused = await fixture.vitest({ ...env, FIXTURE_WAIT: '1' })
          expect(refused.passed).toBe(false)
          expect(refused.output).toContain('The server refused the token')
          const empty = await fixture.vitest({
            ...env,
            FIXTURE_WAIT: '1',
            FIXTURE_INCLUDE: 'plain.fixture.mjs',
          })
          expect(empty.passed).toBe(false)
          expect(empty.output).toContain('the run took no screenshots')
        },
        { failFirst: [{ match: 'GET /v1/project', status: 401, times: 99 }] },
      )
    },
  )
})

describe('circi() in a monorepo', () => {
  const fixture = useFixture('monorepo')
  const NAMES = ['packages/a/box.fixture.mjs/box', 'packages/b/box.fixture.mjs/box']

  it(
    "in the projects' own configs: one build with every project's screenshots",
    { timeout: RUN_TIMEOUT },
    async () => {
      await withFake(async (fake, env) => {
        const outcome = await fixture.vitest(env, 'vitest.own.config.ts')
        expect(failureOf(outcome)).toBe('')
        expect(uploadedNames(fake)).toEqual([NAMES])
      })
    },
  )

  it(
    "holds the projects' builds to the wait of the root's plugin",
    { timeout: RUN_TIMEOUT },
    async () => {
      const env = { CI: 'true', FIXTURE_ROOT_WAIT: '1' }
      const outcome = await fixture.vitest(env, 'vitest.own.config.ts')
      expect(outcome.passed).toBe(false)
      expect(outcome.output).toContain('wait is set, but there is no CirCI to ask')
    },
  )

  it(
    "in the projects' own configs with a name each: a build each, with only its own screenshots",
    { timeout: RUN_TIMEOUT },
    async () => {
      await withFake(async (fake, env) => {
        const outcome = await fixture.vitest(
          { ...env, FIXTURE_NAME_A: 'app-a', FIXTURE_NAME_B: 'app-b' },
          'vitest.own.config.ts',
        )
        expect(failureOf(outcome)).toBe('')
        const builds = fake
          .to('/v1/builds')
          .filter((r) => r.path === '/v1/builds')
          .map((r) => String(fake.json(r).name))
        expect(builds.toSorted()).toEqual(['app-a', 'app-b'])
        expect(uploadedNames(fake).map(String).toSorted()).toEqual(NAMES)
      })
    },
  )

  it(
    'at the root, inherited by projects with a root of their own',
    { timeout: RUN_TIMEOUT },
    async () => {
      await withFake(async (fake, env) => {
        const outcome = await fixture.vitest(env, 'vitest.extends.config.ts')
        expect(failureOf(outcome)).toBe('')
        expect(uploadedNames(fake)).toEqual([NAMES])
      })
    },
  )
})

describe('circi() in every setup', () => {
  const fixture = useFixture('monorepo')
  const CAPTURED = ['packages/a/box.fixture.mjs/box']
  const PLACES = ['.circi/screenshots/vitest', 'packages/a/.circi/screenshots/vitest'].map(
    (place) => `${place}/gone.test.ts`,
  )

  const rows = ['none', 'inherited', 'apart'].flatMap((root) =>
    ['', '1'].flatMap((project) =>
      ['', '1'].flatMap((reporter) =>
        ['', 'junit'].map((flag) => ({ root, project, reporter, flag })),
      ),
    ),
  )

  /** One run, in a workspace that kept the screenshots of an earlier one. */
  async function runRow(row: (typeof rows)[number], env: Record<string, string>) {
    for (const place of PLACES) {
      // oxlint-disable-next-line no-await-in-loop -- two small files
      await mkdir(join(fixture.dir(), place), { recursive: true })
      // oxlint-disable-next-line no-await-in-loop -- two small files
      await writeFile(join(fixture.dir(), place, 'old.png'), 'old')
    }
    return fixture.vitest(
      {
        CI: 'true',
        TABLE_ROOT: row.root,
        TABLE_PROJECT: row.project,
        TABLE_REPORTER: row.reporter,
        ...env,
      },
      'vitest.table.config.ts',
      row.flag ? [`--reporter=${row.flag}`] : [],
    )
  }

  // With no circi() anywhere, Vitest's own matcher runs: nothing of this plugin is there to test.
  const withPlugin = rows.filter((row) => row.root !== 'none' || row.project)

  it.each(withPlugin)(
    'root: $root, project: $project, own reporter: $reporter, --reporter: $flag',
    { timeout: RUN_TIMEOUT },
    async (row) => {
      await withFake(async (fake, env) => {
        const captures = row.root === 'inherited' || row.project !== ''
        const outcome = await runRow(row, env)
        // One build with this run's screenshots, or a gate that got none.
        expect(uploadedNames(fake)).toEqual(captures ? [CAPTURED] : [])
        expect(outcome.passed).toBe(captures)
        expect(outcome.output.includes('no project of this run uses circi()')).toBe(!captures)
      })
      const withoutToken = await runRow(row, {})
      expect(withoutToken.output).toContain('wait is set, but there is no CirCI to ask')
      expect(withoutToken.passed).toBe(false)
    },
  )

  it.each(['', 'junit'])(
    "lets a project's own wait: false win over the root's (--reporter: %s)",
    { timeout: RUN_TIMEOUT },
    async (flag) => {
      const row = { root: 'apart', project: '1', reporter: '', flag }
      const outcome = await runRow(row, { TABLE_PROJECT_WAIT: 'false' })
      expect(failureOf(outcome)).toBe('')
    },
  )
})
