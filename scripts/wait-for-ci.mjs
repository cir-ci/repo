#!/usr/bin/env node
// Waits until CircleCI is green for one commit: `node scripts/wait-for-ci.mjs <sha>`. The release workflow
// (.github/workflows/release.yml) runs it before it publishes anything. Exits 0 when every job in REQUIRED has
// succeeded for that commit, and 1 with the reason when one failed, never started or didn't finish in time.
//
// CircleCI reports each job as a commit status, "pending" as soon as its workflow starts. Only the newest status
// of a job counts, so after a rerun in CircleCI, "Re-run failed jobs" on GitHub picks up the new result.
//
// Reads GITHUB_REPOSITORY and GH_TOKEN (a token that can read commit statuses). CI_TIMEOUT_MINUTES: how long to
// wait in all. CI_START_MINUTES: how long a job may go without any status before it counts as missing.
const REQUIRED = ['gate', 'native-diff', 'terraform', 'helm', 'e2e', 'compose-smoke'].map(
  (job) => `ci/circleci: ${job}`,
)

const repository = process.env.GITHUB_REPOSITORY
const token = process.env.GH_TOKEN
const sha = process.argv[2]
if (!repository || !token) throw new Error('Set GITHUB_REPOSITORY and GH_TOKEN')
if (!sha) throw new Error('Usage: wait-for-ci.mjs <commit sha>')
const minutes = (name, fallback) => Number(process.env[name] ?? fallback) * 60_000
const timeout = minutes('CI_TIMEOUT_MINUTES', 120)
const startTimeout = minutes('CI_START_MINUTES', 15)
const POLL = 30_000

/** The newest status of each context, or null when GitHub didn't answer (asked again at the next poll). */
async function statuses() {
  try {
    const response = await fetch(
      `https://api.github.com/repos/${repository}/commits/${sha}/status?per_page=100`,
      {
        headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(20_000),
      },
    )
    if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
    const body = await response.json()
    return new Map(body.statuses.map((s) => [s.context, s]))
  } catch (err) {
    console.log(`GitHub didn't answer: ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

function stop(message) {
  console.log(
    `::error title=Nothing was published::${message} Once CircleCI is green for ${sha}, use "Re-run failed jobs" here.`,
  )
  process.exit(1)
}

const start = Date.now()
let last = ''
for (;;) {
  // oxlint-disable-next-line no-await-in-loop -- a poll: each round waits for the one before
  const found = await statuses()
  const waited = Date.now() - start
  const late = waited >= timeout
  if (found) {
    const state = (context) => found.get(context)?.state ?? 'missing'
    const report = REQUIRED.map((context) => `${context}: ${state(context)}`).join('\n')
    if (report !== last) console.log(`After ${Math.round(waited / 60_000)} min:\n${report}`)
    last = report

    const red = REQUIRED.filter((c) => ['failure', 'error'].includes(state(c)))
    if (red.length > 0) {
      const links = red.map((c) => `${c} (${found.get(c)?.target_url ?? 'no link'})`)
      stop(`CI failed for ${sha}: ${links.join(', ')}.`)
    }
    if (REQUIRED.every((c) => state(c) === 'success')) break

    const missing = REQUIRED.filter((c) => state(c) === 'missing')
    if (missing.length > 0 && (late || waited >= startTimeout)) {
      stop(`CircleCI never reported ${missing.join(', ')} for ${sha}.`)
    }
  }
  if (late) {
    const open = found ? REQUIRED.filter((c) => found.get(c)?.state !== 'success') : REQUIRED
    stop(`CI didn't finish within ${timeout / 60_000} minutes: ${open.join(', ')}.`)
  }
  // oxlint-disable-next-line no-await-in-loop -- as above
  await new Promise((resolve) => setTimeout(resolve, POLL))
}
console.log(`CircleCI is green for ${sha}.`)
