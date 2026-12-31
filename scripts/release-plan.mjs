#!/usr/bin/env node
// Decides, for the release workflow (.github/workflows/release.yml), whether a commit is a release. Every
// package's version is in its package.json, and only merging the Version Packages pull request changes one.
//
//   node scripts/release-plan.mjs <before>   prints release=true when a version changed since <before> (the
//       commit main was on before the push) and no changeset is pending. A pending changeset means the commit
//       also holds unreleased code, so its versions aren't what they say. Without <before> (a manual run) only
//       the changesets decide.
//   node scripts/release-plan.mjs --superseded   prints superseded=true when origin/main has other versions than
//       this commit: a newer release has been merged. It publishes everything this one hasn't, and publishing
//       this one after it would move npm's `latest` back.
import { execFileSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dirname, '..')
const git = (...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })

/** Every workspace package's version at a commit, one `path version` line each. */
function versions(ref) {
  return git('ls-tree', '-r', '--name-only', ref)
    .split('\n')
    .filter((path) => /^(apps\/[^/]+|packages\/[^/]+|e2e|dev|perf)\/package\.json$/.test(path))
    .map((path) => `${path} ${JSON.parse(git('show', `${ref}:${path}`)).version}`)
    .join('\n')
}

function known(ref) {
  try {
    git('cat-file', '-e', `${ref}^{commit}`)
    return true
  } catch {
    return false
  }
}

const before = process.argv[2]
if (before === '--superseded') {
  console.log(`superseded=${versions('HEAD') !== versions('origin/main')}`)
} else {
  const pending = readdirSync(join(root, '.changeset')).some(
    (file) => file.endsWith('.md') && file !== 'README.md',
  )
  // An unknown <before> (a force push) can't rule a release out; publishing skips what is already published.
  const changed = !before || !known(before) || versions('HEAD') !== versions(before)
  if (changed && pending) {
    console.error(
      'Not a release: .changeset/ holds changes that the versions here do not count yet.',
    )
  }
  console.log(`release=${changed && !pending}`)
}
