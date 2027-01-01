#!/usr/bin/env node
// Waits until CircleCI is green for one commit: `node scripts/wait-for-ci.mjs <sha>`. The release workflow
// (.github/workflows/release.yml) runs it before it publishes anything. Exits 0 when every job in REQUIRED has
// succeeded for that commit, and 1 with the reason when one failed, never started or didn't finish in time.
//
// CircleCI reports each job as commit statuses: "pending" as soon as its workflow starts, then its result, both with
// the job's own link. A commit can have several pipelines (a rerun, the nightly run, another branch at the same
// commit), whose statuses share a name, and GitHub itself only looks at the newest. This reads all of them: it waits
// while any run of a job is unfinished, and then takes the run that finished last, so a rerun in CircleCI and
// "Re-run failed jobs" on GitHub replace a red result, but no run hides one that is still going. Statuses from anyone
// but CircleCI's app don't count. That a green end-to-end job really ran its tests is up to scripts/e2e-needed.sh,
// which never skips them for a release or for a commit that is on main.
//
// Reads GITHUB_REPOSITORY and GH_TOKEN (a token that can read commit statuses). CI_TIMEOUT_MINUTES: how long to
// wait in all. CI_START_MINUTES: how long a job may go without any status before it counts as missing.
// CI_POLL_SECONDS and GITHUB_API_URL are for the tests (packages/config/test/release-scripts.test.ts).
const REQUIRED = ['gate', 'native-diff', 'terraform', 'helm', 'e2e', 'compose-smoke'].map(
  (job) => `ci/circleci: ${job}`,
)
const REPORTER = 'circleci-app[bot]'

const repository = process.env.GITHUB_REPOSITORY
const token = process.env.GH_TOKEN
const api = process.env.GITHUB_API_URL ?? 'https://api.github.com'
const sha = process.argv[2]
if (!repository || !token) throw new Error('Set GITHUB_REPOSITORY and GH_TOKEN')
if (!sha) throw new Error('Usage: wait-for-ci.mjs <commit sha>')
const minutes = (name, fallback) => Number(process.env[name] ?? fallback) * 60_000
const timeout = minutes('CI_TIMEOUT_MINUTES', 120)
const startTimeout = minutes('CI_START_MINUTES', 15)
const poll = Number(process.env.CI_POLL_SECONDS ?? 30) * 1000

/** Every status of the commit, newest first. */
async function allStatuses(page = 1) {
  const response = await fetch(
    `${api}/repos/${repository}/commits/${sha}/statuses?per_page=100&page=${page}`,
    {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    },
  )
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
  const statuses = await response.json()
  return statuses.length < 100 ? statuses : [...statuses, ...(await allStatuses(page + 1))]
}

/** Each required job's state and link, or null when GitHub didn't answer (asked again at the next poll). */
async function results() {
  let statuses
  try {
    statuses = await allStatuses()
  } catch (err) {
    console.log(`GitHub didn't answer: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
  return new Map(
    REQUIRED.map((context) => {
      const own = statuses.filter((s) => s.context === context && s.creator?.login === REPORTER)
      // The newest status of each run; the list is newest first.
      const runs = [...Map.groupBy(own, (s) => s.target_url).values()].map(([newest]) => newest)
      const result = runs.find((s) => s.state === 'pending') ?? runs[0]
      return [context, { state: result?.state ?? 'missing', link: result?.target_url }]
    }),
  )
}

function stop(message) {
  console.log(
    `::error title=Nothing more was published::${message} Once CircleCI is green for ${sha}, use "Re-run failed jobs" here.`,
  )
  process.exit(1)
}

const start = Date.now()
let last = ''
for (;;) {
  // oxlint-disable-next-line no-await-in-loop -- a poll: each round waits for the one before
  const found = await results()
  const waited = Date.now() - start
  const late = waited >= timeout
  const inState = (...states) => REQUIRED.filter((c) => states.includes(found?.get(c).state))
  if (found) {
    const report = REQUIRED.map((context) => `${context}: ${found.get(context).state}`).join('\n')
    if (report !== last) console.log(`After ${Math.round(waited / 60_000)} min:\n${report}`)
    last = report

    const red = inState('failure', 'error')
    if (red.length > 0) {
      const links = red.map((c) => `${c} (${found.get(c).link ?? 'no link'})`)
      stop(`CI failed for ${sha}: ${links.join(', ')}.`)
    }
    if (inState('success').length === REQUIRED.length) break

    const missing = inState('missing')
    if (missing.length > 0 && (late || waited >= startTimeout)) {
      stop(`CircleCI never reported ${missing.join(', ')} for ${sha}.`)
    }
  }
  if (late) {
    const open = found
      ? inState('pending').map((c) => `${c} (${found.get(c).link ?? 'no link'})`)
      : REQUIRED
    stop(
      `CI didn't finish within ${timeout / 60_000} minutes: ${open.join(', ')}. If CircleCI shows that a run there has ended (canceled, say), its status stays pending and no rerun replaces it: release from a newer commit on main instead, by merging the next Version Packages pull request or with "Run workflow".`,
    )
  }
  // oxlint-disable-next-line no-await-in-loop -- as above
  await new Promise((resolve) => setTimeout(resolve, poll))
}
console.log(`CircleCI is green for ${sha}.`)
