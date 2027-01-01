import { existsSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { isCi, withheldSecrets } from './ci-env.ts'
import { errorLine } from './errors.ts'
import type { CirciOptions } from './options.ts'
import { uploadSite } from './site.ts'
import { upload } from './upload.ts'

/**
 * What a `<name>.png.json` beside a capture holds: free-form JSON that `collectScreenshots` reads
 * and the server keeps with the screenshot (the labels that come later are read from it). The
 * integrations agree on: `storyId` (Storybook), `browser` (a name) and `viewport` (a string: its
 * name, or `1280x720`).
 */
export type CaptureMetadata = Record<string, unknown>

/** Writes a capture and, when there is metadata, its `.png.json` sidecar, creating the folder. */
export async function writeCapture(
  file: string,
  png: Uint8Array,
  metadata?: CaptureMetadata,
): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  await Promise.all([
    writeFile(file, png),
    metadata ? writeFile(`${file}.json`, `${JSON.stringify(metadata, null, 2)}\n`) : undefined,
  ])
}

/**
 * Removes the captures of earlier runs from a tool's folder, so that a run uploads only its own, and
 * returns the names (`a/b.png`) of the images left. Only what `isOwn` recognizes goes, and the folders
 * that leaves empty: `dir` can be a folder with the user's own files in it. By default an image is ours
 * when `writeCapture` gave it a sidecar. Links are left alone, but `dir` itself may be one.
 */
export function cleanCaptures(
  dir: string,
  isOwn: (name: string) => boolean = () => false,
): string[] {
  const left: string[] = []
  const visit = (folder: string): void => {
    let removed = false
    for (const entry of readFolder(join(dir, folder))) {
      const name = folder ? `${folder}/${entry.name}` : entry.name
      const path = join(dir, name)
      if (entry.isDirectory() && entry.name !== 'node_modules' && entry.name !== '.git') {
        visit(name)
        removed ||= !existsSync(path)
      } else if (entry.isFile() && entry.name.endsWith('.png')) {
        const sidecar = hasOurSidecar(path)
        if (sidecar) rmSync(`${path}.json`, { force: true })
        if (sidecar || isOwn(name)) {
          rmSync(path, { force: true })
          removed = true
        } else left.push(name)
      }
    }
    if (folder && removed && readFolder(join(dir, folder)).length === 0)
      rmdirSync(join(dir, folder))
  }
  visit('')
  return left
}

/** Some file systems keep times in steps of 2 seconds. */
const TIME_STEP_MS = 2000

/** How many images under `dir` were last written before `startedAt`. */
function countOlder(dir: string, startedAt: number): number {
  let count = 0
  for (const entry of readFolder(dir)) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) count += countOlder(path, startedAt)
    else if (entry.isFile() && entry.name.endsWith('.png')) {
      const written = statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? startedAt
      if (written < startedAt - TIME_STEP_MS) count += 1
    }
  }
  return count
}

function readFolder(path: string) {
  try {
    return readdirSync(path, { withFileTypes: true })
  } catch {
    // Not there: nothing to remove.
    return []
  }
}

/** The integrations' sidecars name the spec or the story; someone else's JSON doesn't. */
function hasOurSidecar(png: string): boolean {
  try {
    const metadata: unknown = JSON.parse(readFileSync(`${png}.json`, 'utf8'))
    return (
      typeof metadata === 'object' &&
      metadata !== null &&
      ('spec' in metadata || 'storyId' in metadata)
    )
  } catch {
    return false
  }
}

export namespace uploadCaptures {
  export interface Options extends Omit<CirciOptions.Common, 'dir' | 'root' | 'clean'> {
    /** The folder with the captures, absolute (or relative to the working directory). */
    dir: string
    /** The build's name when `name` isn't set: each integration has its own (`vitest`, `storybook`). */
    defaultName: string
    /**
     * The exit code for an upload that failed when `strict` or `wait` is set. Default 2, the CLI's code for
     * an error (1 means "changes need review"); `@circi/vitest` keeps 1, which it has always used.
     */
    strictExitCode?: 1 | 2
    /** When the run started (`Date.now()`): images in `dir` from before it are uploaded too, and it says so. */
    startedAt?: number | undefined
    /** Looked at only once there are credentials: no captures means nothing to upload. */
    isEmpty?: () => Promise<boolean>
    /** How the tests that took the captures ended: only a `passed` run uploads, unless `uploadOnFailure`. */
    testRun?: 'passed' | 'failed' | 'interrupted'
    uploadOnFailure?: boolean
    /** How long `wait` waits for the build, in milliseconds. Default: the CLI's. */
    waitTimeoutMs?: number
    /** Allow `git fetch` to complete shallow history. Default true. */
    fetch?: boolean
    cwd?: string
    env?: Record<string, string | undefined>
    /** For tests. */
    uploadImpl?: (options: upload.Options) => Promise<Pick<upload.Result, 'exitCode'>>
  }

  export interface Result {
    /**
     * `skipped`: no `CIRCI_API_URL` or `CIRCI_TOKEN`. `withheld`: the tests failed or were interrupted.
     * `empty`: no captures (and no shard to report). `uploaded`.
     * `failed`: the upload threw (reported, not thrown).
     */
    status: 'skipped' | 'withheld' | 'empty' | 'uploaded' | 'failed'
    /**
     * What the run's exit code should become: the upload's own (1 changes need review, 2 an error)
     * when `wait` is set, `strictExitCode` when `wait` got no result to wait for or a `strict` upload
     * failed, else 0 (`withheld` too: the test runner already fails the run).
     */
    exitCode: 0 | 1 | 2
  }
}

/**
 * The end of every integration's run (Vitest, Storybook, Cypress): send the captures in `dir` to
 * CirCI as one build, unless there is nothing to send or nowhere to send it, and never throw. The
 * policy lives here once: credentials from the options, else `CIRCI_API_URL` and `CIRCI_TOKEN`;
 * without them a notice and no upload; a run whose tests failed uploads nothing; a failed upload is
 * reported and `strict` turns it into an exit code; `wait` lets the build's result decide the exit
 * code, and fails when there is none (no upload, no captures, no token on CI).
 */
export async function uploadCaptures(
  options: uploadCaptures.Options,
): Promise<uploadCaptures.Result> {
  const log = options.log ?? ((line: string) => console.log(line))
  const env = options.env ?? process.env
  const apiUrl = options.apiUrl ?? env.CIRCI_API_URL
  const token = options.token ?? env.CIRCI_TOKEN
  const failure = options.strictExitCode ?? 2
  if (!apiUrl || !token) {
    const reason = skipReason(env)
    if (reason) {
      log(`[circi] skipped: ${reason}`)
      return { status: 'skipped', exitCode: 0 }
    }
    // On someone's own machine a run without a token is an ordinary one, whatever the config waits for.
    if (options.wait && isCi(env)) {
      log(
        '[circi] error: wait is set, but there is no CirCI to ask: set CIRCI_API_URL and CIRCI_TOKEN',
      )
      return { status: 'skipped', exitCode: failure }
    }
    log('[circi] skipped: set CIRCI_API_URL and CIRCI_TOKEN to upload screenshots')
    return { status: 'skipped', exitCode: 0 }
  }
  if ((options.testRun ?? 'passed') !== 'passed' && !options.uploadOnFailure) {
    const what = options.testRun === 'interrupted' ? 'the run was interrupted' : 'tests failed'
    log(
      `[circi] nothing uploaded: ${what}, and screenshots that weren't taken would show as removed. Set uploadOnFailure to upload anyway.`,
    )
    if (options.shard) log(missingShardNotice(options.shard))
    return { status: 'withheld', exitCode: 0 }
  }
  if (await options.isEmpty?.()) {
    // One shard of a parallel build still reports in, empty: the build waits for every shard.
    if (!options.shard) {
      if (options.wait) {
        log('[circi] error: wait is set, but the run took no screenshots')
        return { status: 'empty', exitCode: failure }
      }
      log('[circi] no screenshots found, nothing to upload')
      return { status: 'empty', exitCode: 0 }
    }
    log('[circi] no screenshots found in this shard; reporting it so the build can complete')
  }
  const older = options.startedAt === undefined ? 0 : countOlder(options.dir, options.startedAt)
  if (older > 0) {
    log(
      `[circi] ${older === 1 ? "1 image in the folder isn't" : `${older} images in the folder aren't`} from this run and will be uploaded too: ${options.dir}`,
    )
  }
  try {
    const result = await (options.uploadImpl ?? upload)({
      dir: options.dir,
      apiUrl,
      token,
      name: options.name ?? options.defaultName,
      wait: options.wait ?? false,
      ...(options.shard ? { shard: options.shard } : {}),
      ...(options.waitTimeoutMs ? { waitTimeoutMs: options.waitTimeoutMs } : {}),
      ...(options.fetch === false ? { fetch: false } : {}),
      ...(options.cwd ? { cwd: options.cwd } : {}),
      env,
      log,
    })
    return {
      status: 'uploaded',
      exitCode: options.wait && result.exitCode !== 0 ? result.exitCode : 0,
    }
  } catch (err) {
    log(`[circi] upload failed: ${errorLine(err)}`)
    return { status: 'failed', exitCode: options.strict || options.wait ? failure : 0 }
  }
}

/**
 * Whether a run with `wait` that got no result has to fail: it had credentials, or it is a CI job that
 * should have had them. The same cases `uploadCaptures` fails.
 */
export function owesResult(
  env: Record<string, string | undefined>,
  given: { apiUrl?: string | undefined; token?: string | undefined } = {},
): boolean {
  if ((given.apiUrl ?? env.CIRCI_API_URL) && (given.token ?? env.CIRCI_TOKEN)) return true
  return isCi(env) && skipReason(env) === undefined
}

/** Why there is no token when the CI holds it back on purpose; undefined when that isn't known. */
function skipReason(env: Record<string, string | undefined>): string | undefined {
  try {
    return withheldSecrets(env, (path) => JSON.parse(readFileSync(path, 'utf8')))
  } catch {
    // An event file that can't be read says nothing about forks.
    return undefined
  }
}

/** For a shard that sends nothing: the server isn't told, and the others wait for it. */
export function missingShardNotice(shard: { index: number; total: number }): string {
  return `[circi] this is shard ${shard.index + 1} of ${shard.total}: the build can't finish without it. Once it's fixed, re-run every shard, not only this one.`
}

export namespace uploadSiteAfter {
  export interface Options extends Pick<
    CirciOptions.Common,
    'apiUrl' | 'token' | 'strict' | 'shard' | 'log'
  > {
    /** The built site, such as Storybook's output or Vitest's HTML report. */
    dir: string
    /** The site's name in the project (`storybook`, `vitest-report`). */
    name: string
    /** The site's kind, so CirCI doesn't have to guess from the files. */
    kind: string
    /** Whether the captures were uploaded: the site goes up only after them, never alone. */
    capturesUploaded: boolean
    /** The exit code for a failed site upload when `strict` is set. Default 2, as `uploadCaptures`. */
    strictExitCode?: 1 | 2
    cwd?: string
    env?: Record<string, string | undefined>
    /** For tests. */
    uploadSiteImpl?: (options: uploadSite.Options) => Promise<unknown>
  }

  export interface Result {
    /** `skipped`: not this run's job (see the rules on `uploadSiteAfter`). */
    status: 'skipped' | 'uploaded' | 'failed'
    exitCode: 0 | 1 | 2
  }
}

/**
 * Hosts a built site next to the captures, after `uploadCaptures` uploaded them. It does so only
 * when the captures were uploaded, there is an address and a token (the options, else
 * `CIRCI_API_URL` and `CIRCI_TOKEN`), and this is the whole run or the first shard (one shard hosts
 * the site; the others send only their screenshots). A failed site upload is logged as
 * "[circi] site upload failed: ..." and never thrown; only `strict` turns it into an exit code.
 */
export async function uploadSiteAfter(
  options: uploadSiteAfter.Options,
): Promise<uploadSiteAfter.Result> {
  const log = options.log ?? ((line: string) => console.log(line))
  const env = options.env ?? process.env
  const apiUrl = options.apiUrl ?? env.CIRCI_API_URL
  const token = options.token ?? env.CIRCI_TOKEN
  if (!options.capturesUploaded || !apiUrl || !token || (options.shard?.index ?? 0) !== 0) {
    return { status: 'skipped', exitCode: 0 }
  }
  try {
    await (options.uploadSiteImpl ?? uploadSite)({
      dir: options.dir,
      apiUrl,
      token,
      name: options.name,
      kind: options.kind,
      ...(options.cwd ? { cwd: options.cwd } : {}),
      env,
      log,
    })
    return { status: 'uploaded', exitCode: 0 }
  } catch (err) {
    log(`[circi] site upload failed: ${errorLine(err)}`)
    return { status: 'failed', exitCode: options.strict ? (options.strictExitCode ?? 2) : 0 }
  }
}
