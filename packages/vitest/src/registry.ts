import { resolve } from 'node:path'

import { captureName, toolDir } from '@circi/cli/names'

import { noteReporterStarted } from './missed-run.ts'
import type { CirciReporter } from './reporter.ts'
import { DEFAULT_DIR } from './screenshot.ts'

/**
 * Who uploads what in a Vitest run, decided once per run and only here (`settle`).
 *
 * A run can hold several `circi()` plugins (the root's, evaluated again for every project that
 * extends it, and those of the projects' own configs), several `new CirciReporter()` that a config
 * lists, and a `--reporter` flag that drops every reporter of the config. The plugins only say what
 * they know: which project they are in, what they were given. From that `settle` makes the builds,
 * gives each its folder, its reporter, and the `wait` and `strict` that hold for it.
 */

/** Marks a reporter as ours, across copies of this module (Vite bundles one into each config file). */
export const REPORTER_BRAND = Symbol.for('circi.vitest.reporter')

/** What a reporter of ours says about itself. */
export interface ReporterInfo {
  /** Listed in a config by its user; otherwise made by a `circi()`. */
  listed: boolean
  options: CirciReporter.Options
}

/** What a `circi()` was given. */
export interface PluginRecord {
  /** What tells one build from another. */
  key: string
  options: CirciReporter.Options
  /** The reporter that uploads its build, unless the config lists one that does. */
  reporter: object
  /** The reporters of ours that the config with this plugin lists: `--reporter` drops them too. */
  listed: { [REPORTER_BRAND]: ReporterInfo }[]
  /** Adds Vitest's html reporter when hosting its report needs one. */
  addHtmlReporter: (reporters: unknown[], root: string) => void
}

/** A project of the run and the `circi()` in it. */
export interface Claim {
  plugin: PluginRecord
  /** The project's own root. */
  root: string
  /** Undefined for a project without a browser: it has nothing to capture with. */
  browser?: BrowserProject
}

/** A browser project: the test files it runs, and what to call it. */
export interface BrowserProject {
  files: () => Promise<readonly string[]>
  browser: string
  /** Vitest's name for it: unique in the run. */
  name: string
}

export interface Build {
  key: string
  reporter: object
  /** Where its captures go and what their names are relative to, both absolute. */
  dir: string
  root: string
  /** The projects whose captures it holds. */
  claims: Claim[]
  wait: boolean
  strict: boolean
  uploadOnFailure: boolean
}

/** What a run knows, shared by every `circi()` and reporter of ours in it. */
export interface Run {
  /** By Vitest's project object. */
  claims: Map<object, Claim>
  builds: Build[]
  /** The run has a `circi()` somewhere; without one, a listed reporter is on its own. */
  hasPlugin: boolean
  settling?: Promise<void> | undefined
}

/** The parts of Vitest this file uses. */
export interface VitestRun {
  config: { root: string; reporters?: unknown[] }
  vite?: { config?: { plugins?: readonly unknown[] } }
}

const RUNS = Symbol.for('circi.vitest.runs')

function isRunMap(value: unknown): value is WeakMap<object, Run> {
  return value instanceof WeakMap
}

/** What is known of the run with this (root) config; a restarted run has a new config, so starts over. */
function runOf(config: object): Run {
  const existing: unknown = Reflect.get(globalThis, RUNS)
  const runs = isRunMap(existing) ? existing : new WeakMap<object, Run>()
  if (runs !== existing) Reflect.set(globalThis, RUNS, runs)
  const run = runs.get(config) ?? { claims: new Map(), builds: [], hasPlugin: false }
  runs.set(config, run)
  return run
}

export function isOurs(value: unknown): value is { [REPORTER_BRAND]: ReporterInfo } {
  return typeof value === 'object' && value !== null && REPORTER_BRAND in value
}

export function isListed(value: unknown): value is { [REPORTER_BRAND]: ReporterInfo } {
  return isOurs(value) && value[REPORTER_BRAND].listed
}

interface OurPlugin {
  name: 'circi'
  api: PluginRecord
}

function isOurPlugin(plugin: unknown): plugin is OurPlugin {
  return (
    typeof plugin === 'object' &&
    plugin !== null &&
    'name' in plugin &&
    plugin.name === 'circi' &&
    'api' in plugin
  )
}

/**
 * Says that a project has a `circi()`, and returns its build once every project of the run has said
 * so. The nearest plugin counts: Vitest lists an extended config's before the project's own.
 */
export async function claimProject(
  vitest: VitestRun,
  project: object,
  claim: Claim,
): Promise<Build | undefined> {
  const run = runOf(vitest.config)
  run.claims.set(project, claim)
  noteReporterStarted()
  // Vitest calls the hooks of all projects in one go: a microtask later they have all been here.
  run.settling ??= Promise.resolve().then(() => {
    run.settling = undefined
    settle(vitest, run)
  })
  await run.settling
  if (run.claims.get(project) !== claim) return undefined
  return run.builds.find((build) => build.claims.includes(claim))
}

/** What the run decided for one of its reporters; no `build` when it has nothing to do. */
export function roleOf(
  vitest: VitestRun,
  reporter: object,
): { run: Run; build: Build | undefined } {
  const run = runOf(vitest.config)
  // No project has a `circi()`, so nothing has settled the run yet.
  if (run.claims.size === 0 && run.builds.length === 0) settle(vitest, run)
  return { run, build: run.builds.find((build) => build.reporter === reporter) }
}

/** Decides the run's builds and leaves exactly their reporters, and none of ours besides, in the list. */
function settle(vitest: VitestRun, run: Run): void {
  const { config } = vitest
  const reporters = (config.reporters ??= [])
  const root = vitest.vite?.config?.plugins?.findLast(isOurPlugin)?.api
  const claims = [...run.claims.values()]
  run.hasPlugin = root !== undefined || claims.length > 0
  // `--reporter` dropped the ones the config lists: its user has said what uploads, so back they go.
  if (!reporters.some(isListed)) reporters.push(...(root?.listed ?? []))
  const listed = reporters.filter(isListed)

  const builds: Build[] = listed.map((reporter) => {
    const { options } = reporter[REPORTER_BRAND]
    const own = resolve(options.root ?? config.root)
    const dir = resolve(own, toolDir(options.dir ?? DEFAULT_DIR, 'vitest'))
    return newBuild('', reporter, own, dir)
  })
  const ofListed = [...builds]
  for (const claim of claims) {
    const { plugin } = claim
    const covering = coveringBuild(ofListed, claim.root, config.root)
    if (covering) {
      // Two reporters over one folder both upload it: that is what their user asked for.
      for (const build of ofListed) if (build.dir === covering.dir) build.claims.push(claim)
      continue
    }
    let build = builds.find((b) => b.key === plugin.key)
    if (!build) {
      const { options } = plugin
      const own = resolve(options.root ?? config.root)
      build = newBuild(plugin.key, plugin.reporter, own, freeDir(builds, own, options))
      builds.push(build)
    }
    build.claims.push(claim)
  }
  // A root plugin that no project has uploads nothing, and says so.
  if (builds.length === 0 && root) {
    const own = resolve(root.options.root ?? config.root)
    builds.push(newBuild(root.key, root.reporter, own, freeDir([], own, root.options)))
  }

  for (const build of builds) {
    const plugins = build.claims.map((claim) => claim.plugin)
    const own = listed.find((reporter) => reporter === build.reporter)?.[REPORTER_BRAND].options
    // The nearest that says something: the reporter, then each project's plugin, then the root's.
    const asked = (option: 'wait' | 'strict'): boolean =>
      own?.[option] ??
      (plugins.length > 0
        ? plugins.some((plugin) => plugin.options[option] ?? root?.options[option])
        : (root?.options[option] ?? false))
    build.wait = asked('wait')
    build.strict = asked('strict')
    build.uploadOnFailure =
      own?.uploadOnFailure ?? plugins.some((plugin) => plugin.options.uploadOnFailure)
    for (const plugin of plugins) {
      if (plugin.reporter === build.reporter) plugin.addHtmlReporter(reporters, config.root)
    }
  }
  const wanted = new Set(builds.map((build) => build.reporter))
  const others = reporters.filter((reporter) => !isOurs(reporter) || wanted.has(reporter))
  const missing = [...wanted].filter((reporter) => !others.includes(reporter))
  reporters.splice(0, reporters.length, ...others, ...missing)
  run.builds = builds
}

function newBuild(key: string, reporter: object, root: string, dir: string): Build {
  const asked = { wait: false, strict: false, uploadOnFailure: false }
  return { key, reporter, root, dir, claims: [], ...asked }
}

/** Absolute, with `/` at the end and everywhere: Vite writes a project's root so on Windows too. */
function slashed(path: string): string {
  return `${resolve(path).replaceAll('\\', '/')}/`
}

/** The listed reporter's build that a project's captures belong to: the one with the nearest root. */
function coveringBuild(builds: Build[], projectRoot: string, runRoot: string): Build | undefined {
  const covers = (build: Build) =>
    slashed(projectRoot).startsWith(slashed(build.root)) || build.root === resolve(runRoot)
  return builds
    .filter(covers)
    .toSorted((a, b) => b.root.length - a.root.length)
    .at(0)
}

/**
 * The folder of a new build: `<dir>/vitest`, or `<dir>/vitest-<name>` when another build of the run
 * already has that one, so neither uploads or empties the other's captures.
 */
function freeDir(builds: Build[], root: string, { dir, name }: CirciReporter.Options): string {
  const taken = new Set(builds.map((build) => build.dir))
  const folder = (tool: string) => resolve(root, toolDir(dir ?? DEFAULT_DIR, tool))
  let candidate = folder('vitest')
  for (let n = 1; taken.has(candidate); n += 1) {
    const base = `vitest-${captureName(name ?? 'vitest').replaceAll('/', '-')}`
    candidate = folder(n === 1 ? base : `${base}-${n}`)
  }
  return candidate
}

/**
 * What ends the screenshots' names of a build's browser project number `index`. Two `instances`
 * run the same test files, so they would write the same screenshots, the last over the others. The
 * first of those that share any file keeps the plain names, which a config with one browser has too; a later one gets `@firefox`,
 * or its project name when an earlier one has the same browser.
 */
export async function browserSuffix(
  browsers: readonly BrowserProject[],
  index: number,
): Promise<string> {
  const project = browsers[index]
  const earlier = browsers.slice(0, index)
  // One browser has nothing to share: no need to look for files.
  if (!project || earlier.length === 0) return ''
  const files = new Set(await project.files())
  const theirs = await Promise.all(earlier.map((other) => other.files()))
  const twins = earlier.filter((_, i) => theirs[i]?.some((file) => files.has(file)))
  if (twins.length === 0) return ''
  const label = twins.some((other) => other.browser === project.browser)
    ? project.name
    : project.browser
  return `@${captureName(label).replaceAll('/', '-')}`
}
