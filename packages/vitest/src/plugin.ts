import { fileURLToPath } from 'node:url'

import { owesResult } from '@circi/cli'
import { ignoresCase, toolDir } from '@circi/cli/names'

import { htmlReporterAvailable, isHtmlReporterEntry } from './html-report.ts'
import { watchForMissedRun } from './missed-run.ts'
import { type BrowserSettings, PROVIDE_KEY } from './options.ts'
import {
  browserSuffix,
  claimProject,
  isListed,
  type PluginRecord,
  REPORTER_BRAND,
  type VitestRun,
} from './registry.ts'
import { CirciReporter } from './reporter.ts'
import { DEFAULT_DIR } from './screenshot.ts'

export namespace circi {
  export interface Options extends CirciReporter.Options {
    /**
     * Also compare locally, as Vitest does without the plugin: references are saved next to the
     * tests and a changed screenshot fails the test. The captures are uploaded either way.
     * Default `false`: nothing is compared or stored locally and a test never fails on pixels;
     * CirCI is the gate. A changed screenshot fails its test here, so `uploadOnFailure` is on
     * unless you turn it off.
     */
    local?: boolean
  }
}

/** The pieces of a Vite/Vitest config this plugin reads and edits. */
interface TestConfig {
  root?: string
  test?: {
    reporters?: unknown
    setupFiles?: string | string[]
    provide?: Record<string, unknown>
  }
}

/** The parts of Vitest's `configureVitest` context this plugin uses. */
interface VitestContext {
  vitest: VitestRun
  project: {
    name: string
    config: {
      root: string
      browser?: { enabled?: boolean; name?: string }
    }
    provide: (key: typeof PROVIDE_KEY, value: BrowserSettings) => void
    globTestFiles: () => Promise<{ testFiles: string[] }>
  }
}

/** Next to this file, whether it runs from `src/*.ts` or from the built `dist/*.mjs`. */
const setupFile = fileURLToPath(
  new URL(import.meta.url.endsWith('.ts') ? './setup.ts' : './setup.mjs', import.meta.url),
)

/** Vite writes paths with `/` on every system, and so does the browser side. */
const slashed = (path: string): string => path.replaceAll('\\', '/')

/**
 * The Vitest plugin: add it to `plugins` in `vitest.config.ts`, the root's or a project's own.
 *
 * Tests keep Vitest's `await expect(locator).toMatchScreenshot('name')`. The plugin writes each
 * capture to `.circi/screenshots/vitest/<test file>/<name>.png` and the reporter it registers uploads
 * them to CirCI when the run ends.
 */
export function circi(options: circi.Options = {}) {
  const { local = false, ...reporterOptions } = options
  const settings: BrowserSettings = { local, dir: toolDir(options.dir ?? DEFAULT_DIR, 'vitest') }
  const { name, apiUrl, token, dir, root, shard, site } = options
  const given = { uploadOnFailure: local, ...reporterOptions }
  // One reporter for the plugin, however many projects inherit it.
  const reporter = new CirciReporter({ ...given, clean: true }, { ofPlugin: true })
  // Hosting the HTML report needs Vitest's html reporter: added unless it is there, or there is
  // a folder to host instead, or @vitest/ui (which it loads) isn't installed.
  const needsHtml = (reporters: readonly unknown[], from: string): boolean =>
    Boolean(site) &&
    !(typeof site === 'object' && site.dir) &&
    !reporters.some(isHtmlReporterEntry) &&
    htmlReporterAvailable(from)
  const record: PluginRecord = {
    key: JSON.stringify([name ?? 'vitest', apiUrl, token, dir, root, shard, site]),
    options: given,
    reporter,
    listed: [],
    addHtmlReporter(reporters, from) {
      if (needsHtml(reporters, from)) reporters.push(['html', {}])
    },
  }
  return {
    name: 'circi' as const,
    /** How the run finds this plugin among the root's (`settle` in registry.ts). */
    api: record,
    config(config: TestConfig) {
      const test = (config.test ??= {})
      // Vitest takes one reporter as well as a list.
      const configured = test.reporters ?? 'default'
      const reporters: unknown[] = Array.isArray(configured) ? configured : [configured]
      record.listed = reporters.filter(isListed)
      if (!reporters.includes(reporter)) reporters.push(reporter)
      if (needsHtml(reporters, config.root ?? process.cwd())) reporters.push('html')
      test.reporters = reporters
      const setup = test.setupFiles
      const files = setup === undefined ? [] : Array.isArray(setup) ? setup : [setup]
      if (!files.includes(setupFile)) test.setupFiles = [...files, setupFile]
      test.provide = { ...test.provide, [PROVIDE_KEY]: settings }
    },
    /**
     * The root's server starts before any project's, with `config.test` resolved and `--reporter`
     * applied. If no project turns out to have the plugin, `configureVitest` is never called: this
     * keeps the reporters in the run that can say so. Otherwise `settle` sorts the list out.
     */
    configureServer(server: { config: object }) {
      const test: unknown = Reflect.get(server.config, 'test')
      if (typeof test !== 'object' || test === null) return
      if (!('resolvedProjects' in test)) {
        // Vitest 4: what it runs with isn't resolved yet, and can't be reached from here.
        const asked = [given, ...record.listed.map((listed) => listed[REPORTER_BRAND].options)]
        watchForMissedRun({
          fails: asked.some((one) => (one.wait || one.strict) && owesResult(process.env, one)),
          log: options.log ?? ((line) => console.log(line)),
        })
        return
      }
      if ('reporters' in test && Array.isArray(test.reporters)) {
        const reporters: unknown[] = test.reporters
        for (const ours of [reporter, ...record.listed]) {
          if (!reporters.includes(ours)) reporters.push(ours)
        }
      }
    },
    /**
     * Called for each project of the run once every config and flag is resolved, and before Vitest
     * creates its reporters: says who has the plugin, and tells the browser where the reporter that
     * uploads its captures will read them.
     */
    async configureVitest({ vitest, project }: VitestContext) {
      const { browser } = project.config
      let files: Promise<readonly string[]> | undefined
      const own = {
        files: () => (files ??= project.globTestFiles().then((found) => found.testFiles)),
        browser: browser?.name ?? '',
        name: project.name,
      }
      const build = await claimProject(vitest, project, {
        plugin: record,
        root: project.config.root,
        ...(browser?.enabled ? { browser: own } : {}),
      })
      if (!build) return
      const browsers = build.claims.flatMap((claim) => claim.browser ?? [])
      const suffix = await browserSuffix(browsers, browsers.indexOf(own))
      project.provide(PROVIDE_KEY, {
        local,
        dir: slashed(build.dir),
        root: slashed(build.root),
        suffix,
        ignoreCase: ignoresCase(process.platform),
      })
    },
  }
}
