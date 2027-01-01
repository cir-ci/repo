import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

import {
  type CirciOptions,
  shardFromArgs,
  type upload,
  uploadCaptures,
  uploadSiteAfter,
} from '@circi/cli'
import { toolDir } from '@circi/cli/names'

import { cleanVitestCaptures, recordCaptures } from './clean.ts'
import { type CollectedScreenshot, collectDirectory } from './collect.ts'
import { type HtmlReport, watchHtmlReporter } from './html-report.ts'
import { noteReporterStarted, UNUSED } from './missed-run.ts'
import { type Build, REPORTER_BRAND, type ReporterInfo, roleOf } from './registry.ts'
import { DEFAULT_DIR } from './screenshot.ts'

export namespace CirciReporter {
  /** `name` defaults to `vitest`; give each browser project its own (`vitest-chromium`). */
  export interface Options extends CirciOptions.TestRun {
    /**
     * Also host Vitest's HTML report as a site (kind `vitest-report`), so reviewers can open the
     * run's results next to the screenshots. Default `false`. It is uploaded after the screenshots
     * and only when they were, from the first shard only. By default the report is the one
     * Vitest's own `html` reporter writes (`.vitest`, or its `outputDir`): the `circi()` plugin
     * adds that reporter itself when `@vitest/ui` is installed, otherwise add
     * `reporters: ['default', 'html']`. `name` defaults to `vitest-report`; `dir` (relative to the
     * project root) hosts a folder you made yourself instead.
     */
    site?: boolean | { name?: string; dir?: string }
    /** For tests. */
    uploadImpl?: (options: upload.Options) => Promise<Pick<upload.Result, 'exitCode'>>
    collectImpl?: (options: CirciReporter.Options) => Promise<CollectedScreenshot[]>
    uploadSiteImpl?: uploadSiteAfter.Options['uploadSiteImpl']
  }
}

/** The project filter of a run (`--project web`), empty without one. */
function filterOf(project: unknown): readonly unknown[] {
  return Array.isArray(project) ? project : project ? [project] : []
}

/** What Vitest calls once a run is over; only the part we use. */
type RunEnd = (
  modules: readonly unknown[],
  errors: readonly unknown[],
  reason: string,
) => Promise<void>

/**
 * A Vitest reporter that sends the run's screenshots to CirCI when it ends. Add it to
 * `test.reporters`: `['default', new CirciReporter({ name: 'vitest-chromium' })]`.
 */
export class CirciReporter {
  readonly onTestRunEnd: RunEnd
  readonly onInit: (vitest: {
    config: {
      root: string
      reporters?: unknown[]
      mergeReports?: unknown
      project?: unknown
      dangerouslyIgnoreUnhandledErrors?: boolean
    }
    reporters?: unknown[]
    vite?: { config?: { plugins?: readonly unknown[] } }
  }) => void
  readonly [REPORTER_BRAND]: ReporterInfo

  constructor(options: CirciReporter.Options = {}, { ofPlugin = false } = {}) {
    this[REPORTER_BRAND] = { listed: !ofPlugin, options }
    // Captures are written under the Vitest project's root, so that is where to look, whatever
    // directory the run was started from.
    let vitestRoot: string | undefined
    let html: HtmlReport | undefined
    let idle = false
    let ignoresErrors = false
    let unused = false
    /** The images in the folder that aren't captures of ours; undefined when it isn't ours to clean. */
    let foreign: Set<string> | undefined
    let nothingExpected = false
    let startedAt: number | undefined
    // What the run decided for this reporter (`settle` in registry.ts); its options until then.
    let build: Pick<Build, 'wait' | 'strict' | 'uploadOnFailure'> & {
      dir?: string
      root?: string
    } = {
      wait: options.wait ?? false,
      strict: options.strict ?? false,
      uploadOnFailure: options.uploadOnFailure ?? false,
    }
    const folder = (root: string) =>
      build.dir ?? resolve(root, toolDir(options.dir ?? DEFAULT_DIR, 'vitest'))
    this.onInit = (vitest) => {
      vitestRoot = vitest.config.root
      const role = roleOf(vitest, this)
      noteReporterStarted()
      // `--merge-reports` replays the results of other runs: they uploaded their own captures.
      idle = Boolean(vitest.config.mergeReports) || (role.run.hasPlugin && !role.build)
      if (idle) {
        // Not in `reporters` as an instance (a path, or inside another class), so the run's builds
        // were made without it. The gate it asks for still holds.
        if (this[REPORTER_BRAND].listed && !vitest.config.mergeReports) {
          for (const other of role.run.builds) {
            other.wait ||= options.wait ?? false
            other.strict ||= options.strict ?? false
          }
          const log = options.log ?? ((line: string) => console.log(line))
          log(
            '[circi] circi() uploads this run, not the CirciReporter: only its wait and strict count. For its other options, put `new CirciReporter(…)` itself in reporters, or give them to circi()',
          )
        }
        return
      }
      ignoresErrors = vitest.config.dangerouslyIgnoreUnhandledErrors ?? false
      if (role.run.hasPlugin && role.build) {
        build = role.build
        const { claims } = role.build
        const filtered = filterOf(vitest.config.project).length > 0
        unused = role.run.claims.size === 0 && !filtered
        // A run without a browser project that has the plugin (`--project unit`) had nothing to
        // capture, so nothing to wait for. A build that no project is for at all is a mistake,
        // which `wait` reports.
        nothingExpected = !claims.some((claim) => claim.browser) && (claims.length > 0 || filtered)
      }
      if (options.site) html = watchHtmlReporter(vitestRoot, vitest.reporters)
      // A run uploads only its own captures. Synchronous and at init, before any test can write one.
      startedAt = Date.now()
      if (options.clean ?? role.run.hasPlugin) {
        foreign = new Set(cleanVitestCaptures(folder(vitestRoot), build.root ?? vitestRoot))
      }
    }
    this.onTestRunEnd = async (_modules, errors, reason) => {
      if (idle) return
      const root = options.root ?? vitestRoot ?? process.cwd()
      const dir = folder(root)
      if (foreign) {
        const names = (await collectDirectory(dir)).map((shot) => `${shot.name}.png`)
        recordCaptures(
          dir,
          names.filter((name) => !foreign?.has(name)),
        )
      }
      const wait = build.wait && !nothingExpected
      if (unused) {
        const log = options.log ?? ((line: string) => console.log(line))
        log(`[circi] ${UNUSED}`)
      }
      const { strict } = build
      const shard = options.shard ?? shardFromArgs(process.argv)
      const result = await uploadCaptures({
        // The captures are already laid out by name, which is how the CLI names a directory's files.
        dir,
        defaultName: 'vitest',
        name: options.name,
        apiUrl: options.apiUrl,
        token: options.token,
        wait,
        // Vitest calls a run with errors outside any test (an unhandled rejection) passed.
        testRun:
          reason === 'interrupted' || reason === 'failed'
            ? reason
            : errors.length > 0 && !ignoresErrors
              ? 'failed'
              : 'passed',
        uploadOnFailure: build.uploadOnFailure,
        strict,
        // What this reporter has always exited with when a strict upload fails.
        strictExitCode: 1,
        shard,
        log: options.log,
        startedAt,
        isEmpty: async () =>
          (await (options.collectImpl?.({ ...options, root }) ?? collectDirectory(dir))).length ===
          0,
        uploadImpl: options.uploadImpl,
      })
      let exitCode = result.exitCode
      const site = options.site
      if (site && result.status === 'uploaded' && (shard?.index ?? 0) === 0) {
        const log = options.log ?? ((line: string) => console.log(line))
        const given = typeof site === 'object' ? site : {}
        const siteDir = given.dir ? resolve(root, given.dir) : html?.dir
        if (!siteDir) {
          log(
            "[circi] site skipped: Vitest's HTML report isn't configured. Add reporters: ['default', 'html'] (needs @vitest/ui), or give site.dir a folder to host.",
          )
        } else {
          // Every reporter's onTestRunEnd runs at once: the HTML report may still be being written.
          await html?.finished()
          if (existsSync(join(siteDir, 'index.html'))) {
            const hosted = await uploadSiteAfter({
              dir: siteDir,
              name: given.name ?? 'vitest-report',
              kind: 'vitest-report',
              capturesUploaded: true,
              apiUrl: options.apiUrl,
              token: options.token,
              strict,
              strictExitCode: 1,
              shard,
              log: options.log,
              uploadSiteImpl: options.uploadSiteImpl,
            })
            if (hosted.exitCode !== 0) exitCode = hosted.exitCode
          } else {
            log(`[circi] site skipped: ${join(siteDir, 'index.html')} doesn't exist`)
          }
        }
      }
      if (exitCode !== 0) process.exitCode = exitCode
    }
  }
}
