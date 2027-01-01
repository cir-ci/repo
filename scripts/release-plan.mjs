#!/usr/bin/env node
// Answers the release workflow's questions about commits (.github/workflows/release.yml). A release is a commit that
// raises a package's version and leaves no changeset, which is what merging the Version Packages pull request makes. A
// pending changeset means the commit also holds unreleased code, so its versions aren't what they say. A package that
// is only added, removed or renamed doesn't make a release. Run it from the repository's root, with full history.
//
//   release-plan.mjs [<before>]        prints release=true|false for HEAD, pushed on top of <before>. Without <before>
//       (a manual run) only the changesets decide. Fails when versions were raised but a changeset is pending, so that
//       a release that can't go out isn't skipped quietly.
//   release-plan.mjs --superseded      prints superseded=true|false: whether origin/main has a newer release than HEAD.
//       That one publishes everything HEAD hasn't, and publishing HEAD after it would move npm's `latest` back.
//   release-plan.mjs --check-tag <commit> <version>   fails unless <commit>, which carries the tag of
//       @circi/server@<version>, holds that release: it is HEAD or older, has that version and no pending changeset.
import { execFileSync } from 'node:child_process'

const git = (...args) =>
  execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
const lines = (text) => text.split('\n').filter(Boolean)

/** Whether a git command that answers with its exit code says yes. */
function yes(...args) {
  try {
    git(...args)
    return true
  } catch {
    return false
  }
}

/** Every workspace package's version at a commit, by the path of its package.json. */
function versions(ref) {
  const paths = lines(git('ls-tree', '-r', '--name-only', ref)).filter((path) =>
    /^(apps\/[^/]+|packages\/[^/]+|e2e|dev|perf)\/package\.json$/.test(path),
  )
  return new Map(paths.map((path) => [path, JSON.parse(git('show', `${ref}:${path}`)).version]))
}

const newer = (a, b) => a !== b && a.localeCompare(b, 'en', { numeric: true }) > 0

/** Whether a package that both commits have has a higher version in the later one. */
function raises(before, after) {
  const old = versions(before)
  return [...versions(after)].some(([path, version]) => {
    const previous = old.get(path)
    return previous !== undefined && newer(version, previous)
  })
}

const pending = (ref) =>
  lines(git('ls-tree', '--name-only', ref, '.changeset/')).some(
    (path) => path.endsWith('.md') && path !== '.changeset/README.md',
  )

const [question, ...args] = process.argv.slice(2)
if (question === '--superseded') {
  const later = lines(git('rev-list', '--first-parent', 'HEAD..origin/main'))
  console.log(
    `superseded=${later.some((commit) => !pending(commit) && raises(`${commit}^`, commit))}`,
  )
} else if (question === '--check-tag') {
  const [commit, version] = args
  const problem = !yes('merge-base', '--is-ancestor', commit, 'HEAD')
    ? 'which is not this commit or an earlier one'
    : versions(commit).get('apps/server/package.json') !== version
      ? 'which has another version'
      : pending(commit)
        ? 'which also holds unreleased changes (.changeset/)'
        : ''
  if (problem) {
    console.log(
      `::error title=Wrong release tag::@circi/server@${version} is on ${commit}, ${problem}. Nothing was built from it. Move the tag to the commit that released ${version}, then use "Re-run all jobs".`,
    )
    process.exit(1)
  }
} else {
  // An unknown <before> (a force push) can't rule a release out; publishing skips what is already published.
  const raised =
    !question || !yes('cat-file', '-e', `${question}^{commit}`) || raises(question, 'HEAD')
  if (raised && pending('HEAD')) {
    // On stderr: the workflow keeps stdout for the answer.
    console.error(
      '::error title=Release skipped::Nothing was published: this commit has a release but also changes that are not released yet (.changeset/), and CircleCI only tests the newest commit of a push. Merge the next Version Packages pull request: it publishes everything that is still missing. A release that is still waiting for its CI in an earlier run may count as overtaken by this one, and goes out with it.',
    )
    process.exit(1)
  }
  console.log(`release=${raised}`)
}
