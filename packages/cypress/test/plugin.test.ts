import { existsSync } from 'node:fs'
import { mkdir, readFile, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { circi } from '#src/plugin.ts'

import { useTempRoot } from './support/temp-root.ts'

type Handler = (arg: never) => unknown

/** A stand-in for Cypress's `on`: keeps the handlers, so a test can fire the events itself. */
function fakeCypress() {
  const handlers = new Map<string, Handler>()
  function on(event: string, handler: Handler): void {
    handlers.set(event, handler)
  }
  return {
    // Cypress's `on` is typed per event; this one accepts the three the plugin registers.
    on: on as Parameters<ReturnType<typeof circi>>[0],
    fire: async (event: string, arg: unknown): Promise<unknown> => {
      const handler = handlers.get(event)
      if (!handler) throw new Error(`no handler for ${event}`)
      // The test passes what Cypress would.
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion
      return handler(arg as never)
    },
    registered: () => [...handlers.keys()].toSorted(),
  }
}

const failing: circi.Options['uploadImpl'] = () => Promise.reject(new Error('503 from CirCI'))

describe('circi()', () => {
  const temp = useTempRoot()

  function setup(options: circi.Options = {}) {
    const cypress = fakeCypress()
    const lines: string[] = []
    const uploads: Parameters<NonNullable<circi.Options['uploadImpl']>>[0][] = []
    const config = { projectRoot: temp.root() }
    const returned = circi({
      env: { CIRCI_API_URL: 'https://circi.test', CIRCI_TOKEN: 'circi_t' },
      log: (l) => void lines.push(l),
      uploadImpl: (o) => {
        uploads.push(o)
        return Promise.resolve({ exitCode: 0 })
      },
      ...options,
    })(cypress.on, config)
    return { cypress, lines, uploads, config, returned }
  }

  async function screenshot(
    cypress: ReturnType<typeof fakeCypress>,
    details: Record<string, unknown>,
  ) {
    const path = await temp.cypressWrote(`raw-${Math.random()}.png`, String(details.name))
    return cypress.fire('after:screenshot', {
      path,
      specName: 'home.cy.ts',
      testFailure: false,
      ...details,
    })
  }

  it('registers its four events, and hands the config back for setupNodeEvents', () => {
    const { cypress, returned, config } = setup()
    expect(cypress.registered()).toEqual([
      'after:run',
      'after:screenshot',
      'before:run',
      'before:spec',
    ])
    expect(returned).toBe(config)
  })

  it("names a screenshot by its spec's path from the project root, not its base name", async () => {
    const { cypress } = setup()
    await cypress.fire('before:spec', { relative: 'cypress/e2e/admin/home.cy.ts' })
    await screenshot(cypress, { name: 'hero', specName: 'home.cy.ts' })
    await cypress.fire('before:spec', { relative: 'cypress/e2e/public/home.cy.ts' })
    await screenshot(cypress, { name: 'hero', specName: 'home.cy.ts' })
    const base = join(temp.root(), '.circi/screenshots/cypress/cypress/e2e')
    expect(existsSync(join(base, 'admin/home.cy.ts/hero.png'))).toBe(true)
    expect(existsSync(join(base, 'public/home.cy.ts/hero.png'))).toBe(true)
    const sidecar = await readFile(join(base, 'admin/home.cy.ts/hero.png.json'), 'utf8')
    expect(JSON.parse(sidecar).spec).toBe('cypress/e2e/admin/home.cy.ts')
  })

  it('skips a screenshot whose name has nothing usable, and says so', async () => {
    const { cypress, lines } = setup()
    await expect(screenshot(cypress, { name: '!!' })).resolves.toEqual({})
    expect(lines).toEqual(['[circi] skipped screenshot "!!": "!!" is not a usable screenshot name'])
    expect(existsSync(join(temp.root(), '.circi'))).toBe(false)
  })

  it('keeps names in other scripts, and refuses two names for one file', async () => {
    const { cypress, uploads } = setup()
    await screenshot(cypress, { name: '首页' })
    expect(existsSync(join(temp.root(), '.circi/screenshots/cypress/home.cy.ts/首页.png'))).toBe(
      true,
    )
    await screenshot(cypress, { name: 'price: 5' })
    await expect(screenshot(cypress, { name: 'price: $5' })).rejects.toThrow(
      '"price: 5" and "price: $5" would both be saved as price-5.png',
    )
    // Whatever Cypress makes of that throw, the run fails.
    await expect(cypress.fire('after:run', { totalFailed: 0 })).rejects.toThrow('price-5.png')
    expect(uploads).toHaveLength(0)
    // The next run starts over.
    await cypress.fire('before:run', {})
    await expect(screenshot(cypress, { name: 'price: $5' })).resolves.toEqual({})
  })

  it('stops the run before its tests when CIRCI_SHARD is wrong', async () => {
    const { cypress } = setup({ env: { CIRCI_SHARD: '0/4' } })
    await expect(cypress.fire('before:run', {})).rejects.toThrow(/CIRCI_SHARD.*1\/4/)
  })

  it("empties and uploads only its own folder, never another tool's under the same dir", async () => {
    const other = join(temp.root(), '.circi/screenshots/vitest')
    await mkdir(other, { recursive: true })
    await writeFile(join(other, 'other.png'), 'x')
    const { cypress, uploads } = setup()
    await cypress.fire('before:run', {})
    expect(existsSync(join(other, 'other.png'))).toBe(true)
    await screenshot(cypress, { name: 'a' })
    await cypress.fire('after:run', { runs: [] })
    expect(uploads[0]?.dir).toBe(join(temp.root(), '.circi/screenshots/cypress'))
  })

  it('copies a named screenshot to <dir>/<spec>/<name>.png with a sidecar', async () => {
    const { cypress } = setup()
    await cypress.fire('before:run', { browser: { name: 'chrome' } })
    const result = await screenshot(cypress, { name: 'button/primary' })
    // Nothing is renamed or moved for Cypress.
    expect(result).toEqual({})
    const file = join(temp.root(), '.circi/screenshots/cypress/home.cy.ts/button/primary.png')
    expect(await readFile(file, 'utf8')).toBe('button/primary')
    expect(JSON.parse(await readFile(`${file}.json`, 'utf8'))).toEqual({
      spec: 'home.cy.ts',
      browser: 'chrome',
    })
  })

  it("takes the viewport from the screenshot's details, or else from the config", async () => {
    const { cypress } = setup()
    await screenshot(cypress, { name: 'a', viewport: { width: 1, height: 2 } })
    const first = join(temp.root(), '.circi/screenshots/cypress/home.cy.ts/a.png.json')
    expect(JSON.parse(await readFile(first, 'utf8')).viewport).toBe('1x2')

    const withConfig = fakeCypress()
    circi({ root: temp.root() })(withConfig.on, {
      projectRoot: temp.root(),
      viewportWidth: 1000,
      viewportHeight: 660,
    })
    await screenshot(withConfig, { name: 'b' })
    const second = join(temp.root(), '.circi/screenshots/cypress/home.cy.ts/b.png.json')
    expect(JSON.parse(await readFile(second, 'utf8')).viewport).toBe('1000x660')
  })

  it("skips Cypress's automatic failure screenshot and unnamed ones", async () => {
    const { cypress } = setup()
    await screenshot(cypress, { name: 'home (failed)', testFailure: true })
    await screenshot(cypress, { name: null })
    await screenshot(cypress, { name: undefined })
    expect(existsSync(join(temp.root(), '.circi'))).toBe(false)
  })

  it('keeps the last when a name is taken twice, as a retried test does', async () => {
    const { cypress } = setup()
    const path = await temp.cypressWrote('one.png', 'first')
    await cypress.fire('after:screenshot', { path, specName: 'a.cy.ts', name: 'x' })
    await writeFile(path, 'second')
    await cypress.fire('after:screenshot', { path, specName: 'a.cy.ts', name: 'x' })
    const file = join(temp.root(), '.circi/screenshots/cypress/a.cy.ts/x.png')
    expect(await readFile(file, 'utf8')).toBe('second')
  })

  it("removes earlier captures when a run starts, unless told not to, and never the user's files", async () => {
    const kept = join(temp.root(), '.circi/screenshots/cypress/old.cy.ts')
    await mkdir(kept, { recursive: true })
    await writeFile(join(kept, 'old.png'), 'x')
    await writeFile(join(kept, 'old.png.json'), '{"spec":"old.cy.ts"}')
    await writeFile(join(kept, '../mine.png'), 'x')
    await setup().cypress.fire('before:run', {})
    expect(existsSync(kept)).toBe(false)
    expect(existsSync(join(kept, '../mine.png'))).toBe(true)

    await mkdir(kept, { recursive: true })
    await writeFile(join(kept, 'old.png'), 'x')
    await setup({ clean: false }).cypress.fire('before:run', {})
    expect(existsSync(join(kept, 'old.png'))).toBe(true)
  })

  describe('when the run ends', () => {
    it('hands over when the run started, so images from before it are named', async () => {
      const { cypress, uploads, lines } = setup()
      const mine = join(temp.root(), '.circi/screenshots/cypress/logo.png')
      await mkdir(join(mine, '..'), { recursive: true })
      await writeFile(mine, 'x')
      const before = new Date(Date.now() - 60_000)
      await utimes(mine, before, before)
      await cypress.fire('before:run', {})
      await screenshot(cypress, { name: 'a' })
      await cypress.fire('after:run', { totalFailed: 0 })
      expect(uploads).toHaveLength(1)
      expect(lines.join()).toMatch(/1 image in the folder isn't from this run.*screenshots.cypress/)
    })

    it('uploads the folder as one build named cypress, with the CI settings', async () => {
      const { cypress, uploads } = setup()
      await screenshot(cypress, { name: 'a' })
      await cypress.fire('after:run', { runs: [] })
      expect(uploads).toHaveLength(1)
      expect(uploads[0]).toMatchObject({
        dir: join(temp.root(), '.circi/screenshots/cypress'),
        apiUrl: 'https://circi.test',
        token: 'circi_t',
        name: 'cypress',
        wait: false,
      })
      expect(uploads[0]).not.toHaveProperty('shard')
    })

    it('uses the options over the environment, and a custom folder and name', async () => {
      const { cypress, uploads } = setup({
        apiUrl: 'https://other.test',
        token: 'circi_o',
        name: 'cypress-firefox',
        dir: 'shots',
      })
      await screenshot(cypress, { name: 'a' })
      await cypress.fire('after:run', { runs: [] })
      expect(uploads[0]).toMatchObject({
        dir: join(temp.root(), 'shots/cypress'),
        apiUrl: 'https://other.test',
        token: 'circi_o',
        name: 'cypress-firefox',
      })
      expect(existsSync(join(temp.root(), 'shots/cypress/home.cy.ts/a.png'))).toBe(true)
    })

    it('reads the shard from CIRCI_SHARD (1-based), or from the options', async () => {
      const fromEnv = setup({
        env: { CIRCI_API_URL: 'https://circi.test', CIRCI_TOKEN: 't', CIRCI_SHARD: '2/4' },
      })
      await screenshot(fromEnv.cypress, { name: 'a' })
      await fromEnv.cypress.fire('after:run', { runs: [] })
      expect(fromEnv.uploads[0]).toMatchObject({ shard: { index: 1, total: 4 } })

      const fromOption = setup({ shard: { index: 0, total: 3 } })
      await screenshot(fromOption.cypress, { name: 'a' })
      await fromOption.cypress.fire('after:run', { runs: [] })
      expect(fromOption.uploads[0]).toMatchObject({ shard: { index: 0, total: 3 } })
    })

    it('skips with a warning, and does not fail, when there is no token', async () => {
      const { cypress, lines, uploads } = setup({ env: {} })
      await screenshot(cypress, { name: 'a' })
      await expect(cypress.fire('after:run', { runs: [] })).resolves.toBeUndefined()
      expect(lines).toEqual([
        '[circi] skipped: set CIRCI_API_URL and CIRCI_TOKEN to upload screenshots',
      ])
      expect(uploads).toEqual([])
    })

    it('says so, and uploads nothing, when no screenshot was taken', async () => {
      const { cypress, lines, uploads } = setup()
      await cypress.fire('after:run', { runs: [] })
      expect(lines).toEqual(['[circi] no screenshots found, nothing to upload'])
      expect(uploads).toEqual([])
    })

    it('does nothing when Cypress could not run at all', async () => {
      const { cypress, lines, uploads } = setup()
      await screenshot(cypress, { name: 'a' })
      await cypress.fire('after:run', { status: 'failed', failures: 1, message: 'no specs' })
      expect(lines).toEqual([])
      expect(uploads).toEqual([])
    })

    it('uploads nothing after a run with failed tests or a broken spec, unless told to', async () => {
      const failed = setup()
      await screenshot(failed.cypress, { name: 'a' })
      await failed.cypress.fire('after:run', { totalFailed: 1, runs: [{ error: null }] })
      expect(failed.uploads).toEqual([])
      expect(failed.lines.join()).toContain('nothing uploaded: tests failed')

      const broken = setup()
      await screenshot(broken.cypress, { name: 'a' })
      await broken.cypress.fire('after:run', { totalFailed: 0, runs: [{ error: 'no bundle' }] })
      expect(broken.uploads).toEqual([])

      const anyway = setup({ uploadOnFailure: true })
      await screenshot(anyway.cypress, { name: 'a' })
      await anyway.cypress.fire('after:run', { totalFailed: 1, runs: [] })
      expect(anyway.uploads).toHaveLength(1)
    })

    it('with wait, fails the run when the upload fails or nothing was captured', async () => {
      const down = setup({ uploadImpl: failing, wait: true })
      await screenshot(down.cypress, { name: 'a' })
      await expect(down.cypress.fire('after:run', { runs: [] })).rejects.toThrow('exit code 1')
      await expect(setup({ wait: true }).cypress.fire('after:run', { runs: [] })).rejects.toThrow(
        'exit code 1',
      )
    })

    it('logs a failed upload and leaves the run alone, unless strict', async () => {
      const lenient = setup({ uploadImpl: failing })
      await screenshot(lenient.cypress, { name: 'a' })
      await expect(lenient.cypress.fire('after:run', { runs: [] })).resolves.toBeUndefined()
      expect(lenient.lines.join('\n')).toContain('[circi] upload failed: 503 from CirCI')

      const strict = setup({ uploadImpl: failing, strict: true })
      await screenshot(strict.cypress, { name: 'a' })
      await expect(strict.cypress.fire('after:run', { runs: [] })).rejects.toThrow(
        '[circi] exit code 1',
      )
    })

    it('with wait, fails the run when the upload says changes need review', async () => {
      const waiting = setup({
        wait: true,
        uploadImpl: () => Promise.resolve({ exitCode: 1 }),
      })
      await screenshot(waiting.cypress, { name: 'a' })
      await expect(waiting.cypress.fire('after:run', { runs: [] })).rejects.toThrow(
        '[circi] exit code 1',
      )

      // Without wait the exit code isn't the job's to give.
      const quiet = setup({ uploadImpl: () => Promise.resolve({ exitCode: 1 }) })
      await screenshot(quiet.cypress, { name: 'a' })
      await expect(quiet.cypress.fire('after:run', { runs: [] })).resolves.toBeUndefined()
    })
  })
})
