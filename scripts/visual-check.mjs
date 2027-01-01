#!/usr/bin/env node
// Says whether this tree draws the same pictures as the code it started from, without a CirCI server:
// it takes the visual tests' screenshots on both and exits 1 when one changed or is gone.
//
//   pnpm test:visual:pages            the dashboard's pages (apps/web/visual)
//   pnpm test:visual:check            the pages and the components (packages/ui/visual)
//   pnpm test:visual:check --base v1  against another commit (default: where the branch left origin/main)
//
// The base's pictures are taken in a temporary worktree and kept in .circi/reference/<commit>, so
// only the first run on a commit pays for them. They are never committed: they depend on the machine.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const ROOT = resolve(import.meta.dirname, '..')

/** Where each run is, the file that makes it exist at a commit, and where it leaves its pictures. */
const RUNS = {
  web: {
    cwd: 'apps/web',
    test: 'apps/web/visual/pages.visual.test.tsx',
    shots: 'apps/web/.circi/screenshots/vitest',
  },
  ui: {
    cwd: 'packages/ui',
    test: 'packages/ui/visual/ui.visual.test.tsx',
    shots: '.circi/screenshots/vitest',
  },
}

const pictures = (dir) =>
  readdirSync(dir, { recursive: true })
    .filter((file) => file.endsWith('.png'))
    .toSorted((a, b) => a.localeCompare(b))

/**
 * The pictures of `before` and `after` (folders) by what became of them. `same` is asked only
 * about two files whose bytes differ.
 */
export async function compare(before, after, same) {
  const [old, now] = [pictures(before), pictures(after)]
  const changed = []
  for (const file of old.filter((f) => now.includes(f))) {
    const [a, b] = [readFileSync(join(before, file)), readFileSync(join(after, file))]
    // oxlint-disable-next-line no-await-in-loop -- one pair of pictures in memory at a time
    if (!a.equals(b) && !(await same(a, b))) changed.push(file)
  }
  return {
    compared: old.length,
    changed,
    gone: old.filter((f) => !now.includes(f)),
    added: now.filter((f) => !old.includes(f)),
  }
}

/** Whether two PNGs decode to the same pixels. */
export async function samePixels(a, b) {
  const sharp = createRequire(join(ROOT, 'apps/web/package.json'))('sharp')
  const [x, y] = await Promise.all(
    [a, b].map((png) => sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })),
  )
  return x.info.width === y.info.width && x.info.height === y.info.height && x.data.equals(y.data)
}

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()

/** The commit to compare with. Before the page tests reach main, the commit that added them stands in. */
function baseCommit(asked, test) {
  const commit = git('rev-parse', `${asked ?? git('merge-base', 'HEAD', 'origin/main')}^{commit}`)
  if (git('ls-tree', commit, '--', test)) return commit
  const added = git('log', '--diff-filter=A', '--format=%H', '-1', '--', test)
  if (asked || !added) throw new Error(`${test} doesn't exist at ${commit}: nothing to compare.`)
  return added
}

/** Takes the pictures of a tree. CirCI's variables are left out: this run uploads nothing. */
function shoot(tree, run) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith('CIRCI_')),
  )
  const step = (cwd, args, more = {}) =>
    execFileSync('pnpm', args, { cwd, stdio: 'inherit', env: { ...env, ...more } })
  rmSync(join(tree, run.shots), { recursive: true, force: true })
  step(tree, ['turbo', 'run', 'build', '--filter=@circi/vitest', '--concurrency=2'])
  step(join(tree, run.cwd), ['exec', 'vitest', 'run', '--maxWorkers=2'], { VISUAL: '1' })
}

/** The base's pictures, taken once per commit. */
function reference(commit, name, run) {
  const kept = join(ROOT, '.circi/reference', commit, name)
  if (existsSync(kept)) return kept
  const parent = mkdtempSync(join(tmpdir(), 'circi-visual-'))
  const tree = join(parent, 'base')
  console.log(`Taking the ${name} pictures of ${commit.slice(0, 8)} (kept for the next run)`)
  git('worktree', 'add', '--detach', tree, commit)
  try {
    execFileSync('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], {
      cwd: tree,
      stdio: ['ignore', 'ignore', 'inherit'],
    })
    shoot(tree, run)
    cpSync(join(tree, run.shots), kept, { recursive: true })
  } finally {
    git('worktree', 'remove', '--force', tree)
    rmSync(parent, { recursive: true, force: true })
  }
  return kept
}

/** What to run, from the command line. Anything unknown is an error, so a typo can't pass as no change. */
export function parse(args) {
  const { values, positionals } = parseArgs({
    args,
    options: { base: { type: 'string' } },
    allowPositionals: true,
  })
  const unknown = positionals.filter((name) => !(name in RUNS))
  if (positionals.length === 0 || unknown.length > 0)
    throw new Error(`Name what to check: ${Object.keys(RUNS).join(', ')}.`)
  return { names: positionals, asked: values.base }
}

async function main(args) {
  const { names, asked } = parse(args)
  let failed = false
  for (const name of names) {
    const run = RUNS[name]
    const commit = baseCommit(asked, run.test)
    const before = reference(commit, name, run)
    shoot(ROOT, run)
    const after = join(ROOT, run.shots)
    // oxlint-disable-next-line no-await-in-loop -- one run at a time: each fills the machine
    const { compared, changed, gone, added } = await compare(before, after, samePixels)
    console.log(
      `\n${name}: ${compared} pictures of ${commit.slice(0, 8)}, ${changed.length} changed, ${gone.length} gone, ${added.length} new`,
    )
    for (const file of changed)
      console.log(`  changed ${join(after, file)}\n      was ${join(before, file)}`)
    for (const file of gone) console.log(`  gone    ${join(before, file)}`)
    if (compared === 0) console.log(`  no pictures to compare in ${before}`)
    failed ||= compared === 0 || changed.length + gone.length > 0
  }
  process.exitCode = failed ? 1 : 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2))
