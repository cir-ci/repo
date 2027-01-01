#!/usr/bin/env node
// Writes the changeset for a Renovate branch, so a dependency update releases what it changes like any
// other change does (CLAUDE.md: every changed package gets a changeset). Renovate's hosted app runs no
// command of ours, so .github/workflows/renovate-changeset.yml runs this on its branches and commits
// the file. It installs nothing and runs none of the updated code: it only compares the branch's files
// with main's.
//
//   node scripts/renovate-changeset.mjs <base ref> <branch>
//
// A package gets a patch when it uses an updated dependency (a changed version in
// pnpm-workspace.yaml's catalog, where every npm version lives): in its dependencies, peerDependencies
// or optionalDependencies, or in its devDependencies when it's built with tsdown or Vite (the bundles
// inline what they list there), or when an updated file is in its folder (a Cargo.toml, say). A bundled
// package that lists such a package gets one too, since it inlines it; a package that merely depends on
// it doesn't (as with scripts/auto-changeset.mjs, CI asks only for the packages that changed). The
// app's image holds the server, the dashboard and deploy/, so those release @circi/server.
// An update nothing uses (the root's tools, CI images) writes no changeset.
//
// The file is named after the branch, so a newer update rewrites it rather than adding another.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.cwd()
const [base, branch] = process.argv.slice(2)
if (!base || !branch) throw new Error('Usage: renovate-changeset.mjs <base ref> <branch>')
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })

/** The catalog's versions, by package name. */
function catalog(yaml) {
  const block = yaml.match(/^catalog:\n((?:[ \t]+.*\n?|#.*\n?|\n)*)/m)?.[1] ?? ''
  const entries = block.matchAll(
    /^\s+(['"]?)([^'"\s#][^'"]*?)\1:\s*(['"]?)([^'"\s]+)\3\s*(?:#.*)?$/gm,
  )
  return new Map([...entries].map((m) => [m[2], m[4]]))
}
const fork = git('merge-base', base, 'HEAD').trim()
const before = catalog(git('show', `${fork}:pnpm-workspace.yaml`))
const after = catalog(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8'))
const upgrades = [...after]
  .filter(([name, version]) => before.get(name) !== version)
  .map(([name, version]) => ({ name, from: before.get(name), to: version }))
/** Updated files with versions of their own; the changesets themselves aren't an update. */
const files = git('diff', '--name-only', fork, 'HEAD')
  .split('\n')
  .filter((file) => file !== '' && !file.startsWith('.changeset/'))

// pnpm-workspace.yaml's `packages:` list: plain folders, or `dir/*`.
const workspace = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8')
const globs = [
  ...(workspace.match(/^packages:\n((?:\s+- .+\n)+)/m)?.[1] ?? '').matchAll(/- (.+)/g),
].map((m) => m[1].trim().replace(/^['"]|['"]$/g, ''))
const dirs = globs.flatMap((glob) =>
  glob.endsWith('/*')
    ? readdirSync(join(root, glob.slice(0, -2)), { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => `${glob.slice(0, -2)}/${d.name}`)
    : [glob],
)
const packages = dirs
  .filter((dir) => existsSync(join(root, dir, 'package.json')))
  .map((dir) => ({ dir, json: JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')) }))

const RUNTIME = ['dependencies', 'peerDependencies', 'optionalDependencies']
const bundles = (pkg) => /\b(tsdown|vite build)\b/.test(pkg.json.scripts?.build ?? '')
const lists = (pkg, name, fields) => fields.some((field) => pkg.json[field]?.[name] !== undefined)
const uses = (pkg, name) =>
  lists(pkg, name, RUNTIME) || (bundles(pkg) && lists(pkg, name, ['devDependencies']))

const touched = new Set()
const shipped = new Set()
for (const { name } of upgrades) {
  for (const pkg of packages) if (uses(pkg, name)) touched.add(pkg.json.name)
}
for (const file of files) {
  const owner = packages.find((pkg) => file.startsWith(`${pkg.dir}/`))
  const name = owner?.json.name ?? (file.startsWith('deploy/') ? '@circi/server' : undefined)
  if (!name) continue
  touched.add(name)
  shipped.add(file)
}
// A bundle that inlines a touched package changes with it.
for (let grew = true; grew;) {
  grew = false
  for (const pkg of packages) {
    if (touched.has(pkg.json.name) || !bundles(pkg)) continue
    if ([...touched].some((name) => lists(pkg, name, [...RUNTIME, 'devDependencies']))) {
      touched.add(pkg.json.name)
      grew = true
    }
  }
}
if (touched.has('@circi/web')) touched.add('@circi/server')

const slug = branch.replace(/[^\w-]+/g, '-')
const file = join(root, '.changeset', `renovate-${slug}.md`)
if (touched.size === 0) {
  rmSync(file, { force: true })
  process.exit(0)
}
const names = [...touched].toSorted((a, b) => a.localeCompare(b))
const updated = [
  ...upgrades.map(({ name, from, to }) =>
    from ? `${name} from ${from} to ${to}` : `${name} to ${to}`,
  ),
  ...[...shipped].map((path) => `versions in ${path}`),
]
const note = `Dependency update: ${updated.join(', ')}.`
writeFileSync(file, `---\n${names.map((n) => `'${n}': patch`).join('\n')}\n---\n\n${note}\n`)
console.log(`[renovate] wrote .changeset/renovate-${slug}.md (${names.join(', ')})`)
