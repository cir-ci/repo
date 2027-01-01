import { lstatSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { cleanCaptures } from '@circi/cli'
import { DEFAULT_DIR, toolDir } from '@circi/cli/names'

/** Names the captures the last run left, for the next one to remove; next to them, in their folder. */
const RECORD = '.circi-captures.json'

/** A folder named like a script: captures are in one named after their test file. */
const TEST_FILE_FOLDER = /^(.*?\.(?:[cm]?[jt]sx?|vue|svelte|astro))\//

/**
 * Removes the captures earlier runs left in `dir`, and returns the images that aren't ours. The browser
 * writes the captures, without a sidecar, so they are known by where they are: under the path of a test
 * file that exists, in our own default folder under the path of any, or in the last run's record. A
 * reference screenshot of Vitest's (`__screenshots__/a.test.ts/x.png`) is none of these.
 */
export function cleanVitestCaptures(dir: string, root: string): string[] {
  const recorded = new Set(readRecord(dir))
  const isDefault = dir === resolve(root, toolDir(DEFAULT_DIR, 'vitest')) && !isLink(dir)
  return cleanCaptures(dir, (name) => {
    if (recorded.has(name)) return true
    const testFile = TEST_FILE_FOLDER.exec(name)?.[1]
    return testFile !== undefined && (isDefault || isFile(join(root, testFile)))
  })
}

/** Records what this run captured, so that it is recognized when its test file is gone. */
export function recordCaptures(dir: string, captures: readonly string[]): void {
  if (captures.length === 0) return
  writeFileSync(join(dir, RECORD), `${JSON.stringify(captures.toSorted(), null, 2)}\n`)
}

function readRecord(dir: string): string[] {
  try {
    const names: unknown = JSON.parse(readFileSync(join(dir, RECORD), 'utf8'))
    return Array.isArray(names) ? names.filter((name) => typeof name === 'string') : []
  } catch {
    return []
  }
}

function isFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false
}

function isLink(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false
}
