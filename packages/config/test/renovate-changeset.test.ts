import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

/** scripts/renovate-changeset.mjs, run on a small git repository with a branch as Renovate makes it. */
const script = join(import.meta.dirname, '../../../scripts/renovate-changeset.mjs')
const env = { PATH: process.env['PATH'], GIT_CONFIG_GLOBAL: '/dev/null' }
const changeset = '.changeset/renovate-renovate-update.md'
let repo = ''

const run = (file: string, ...args: string[]) =>
  execFileSync(file, args, { cwd: repo, env, encoding: 'utf8' })
const git = (...args: string[]) =>
  run('git', '-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args)

function write(path: string, content: string | object) {
  mkdirSync(dirname(join(repo, path)), { recursive: true })
  writeFileSync(
    join(repo, path),
    typeof content === 'string' ? content : `${JSON.stringify(content)}\n`,
  )
}

const workspace = (versions: Record<string, string>) =>
  `packages:\n  - apps/*\n  - packages/*\ncatalogMode: strict\ncatalog:\n${Object.entries(versions)
    .map(([name, version]) => `  '${name}': ${version}\n`)
    .join('')}  # A comment of ours.\n  plain: 1.0.0\noverrides:\n  other: 9.0.0\n`
const versions = { '@scope/lib': '1.0.0', bundled: '2.0.0', tool: '3.0.0' }

/** Commits the update and returns the changeset it gets, if any. */
function update(change: () => void): string | undefined {
  change()
  git('add', '--all')
  git('commit', '-qm', 'update')
  run('node', script, 'main', 'renovate/update')
  const file = join(repo, changeset)
  return existsSync(file) ? readFileSync(file, 'utf8') : undefined
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), 'circi-renovate-'))
  write('pnpm-workspace.yaml', workspace(versions))
  write('.changeset/README.md', 'Changesets\n')
  write('package.json', { name: 'root', devDependencies: { tool: 'catalog:' } })
  write('apps/server/package.json', {
    name: '@circi/server',
    dependencies: { '@scope/lib': 'catalog:' },
  })
  write('packages/cli/package.json', {
    name: '@circi/cli',
    scripts: { build: 'tsdown' },
    devDependencies: { bundled: 'catalog:' },
  })
  write('packages/plain/package.json', {
    name: '@circi/plain',
    devDependencies: { bundled: 'catalog:' },
  })
  write('packages/plain/Cargo.toml', 'image = "1"\n')
  write('deploy/Dockerfile', 'FROM node:1\n')
  git('init', '-q', '-b', 'main')
  git('add', '--all')
  git('commit', '-qm', 'main')
  git('checkout', '-qb', 'renovate/update')
})
afterEach(() => {
  rmSync(repo, { recursive: true, force: true })
})

describe('the changeset of a Renovate branch', () => {
  it('names the packages that ship or bundle the dependency, and the versions', () => {
    const text = update(() => {
      write(
        'pnpm-workspace.yaml',
        workspace({ ...versions, '@scope/lib': '1.1.0', bundled: '2.0.1' }),
      )
    })
    expect(text).toBe(
      "---\n'@circi/cli': patch\n'@circi/server': patch\n---\n\n" +
        'Dependency update: @scope/lib from 1.0.0 to 1.1.0, bundled from 2.0.0 to 2.0.1.\n',
    )
  })

  it('covers versions kept in a package or in deploy/', () => {
    const text = update(() => {
      write('packages/plain/Cargo.toml', 'image = "2"\n')
      write('deploy/Dockerfile', 'FROM node:2\n')
    })
    expect(text).toContain("'@circi/plain': patch\n'@circi/server': patch\n")
    expect(text).toContain('versions in deploy/Dockerfile, versions in packages/plain/Cargo.toml.')
  })

  it('writes none for a tool, and takes back the one an earlier update had', () => {
    write(changeset, "---\n'@circi/cli': patch\n---\n\nOld.\n")
    const text = update(() => {
      write('pnpm-workspace.yaml', workspace({ ...versions, tool: '4.0.0' }))
    })
    expect(text).toBeUndefined()
  })

  it('ignores what main got since the branch was made, and runs twice with one result', () => {
    const change = () => {
      write('pnpm-workspace.yaml', workspace({ ...versions, bundled: '2.1.0' }))
    }
    const first = update(change)
    git('add', '--all')
    git('commit', '-qm', 'changeset')
    git('checkout', '-q', 'main')
    write('deploy/Dockerfile', 'FROM node:3\n')
    git('commit', '-qam', 'later')
    git('checkout', '-q', 'renovate/update')
    run('node', script, 'main', 'renovate/update')
    expect(readFileSync(join(repo, changeset), 'utf8')).toBe(first)
    expect(first).toContain("'@circi/cli': patch\n---")
  })
})
