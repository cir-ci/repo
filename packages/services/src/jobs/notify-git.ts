import { isMergeQueueBranch } from '@circi/core'
import { openSecret } from '@circi/core/node'
import { type Database, type Job, tryAdvisoryLock } from '@circi/db'
import { sitesForCommit } from '@circi/db/queries'
import {
  buildStateKey,
  buildsForPrSummary,
  getCheckRunId,
  getGitTarget,
  getPrCommentId,
  clearInstallationNeedsAttention,
  setCheckRunId,
  setPrCommentId,
} from '@circi/db/queue'
import { getBuildCounts, getBuildReviewSummary } from '@circi/db/repositories'
import { type IntegrationDefinition, integrationRegistry } from '@circi/integrations'
import {
  checkReport,
  type GitProvider,
  prCommentBody,
  type ProviderRegistry,
  type ReportedBuild,
  type ReportedSite,
} from '@circi/integrations/git'

import { gateInputs } from '#src/builds/gate.ts'
import { flagInstallationAttention } from '#src/notifications/system-notices.ts'

/** The `git-notify` job: show a build's state on its commit and pull request (PLAN §7.4). */

export namespace notifyGit {
  /** What the job needs of a git host adapter. */
  export type Provider = Pick<GitProvider, 'upsertCheckRun' | 'upsertComment'>

  export interface Deps {
    db: Database
    /** What the definitions' git capabilities read: the instance's settings (the GitHub App). */
    context?: Pick<IntegrationDefinition.Context, 'config' | 'fetch'> | undefined
    /** Stands in for the definitions' adapters, by connection kind (tests fake the host's edge). */
    providers?: ProviderRegistry<notifyGit.Provider> | undefined
    /** Shorthand for a `providers` holding only a GitHub adapter. */
    github?: notifyGit.Provider | undefined
    /** Dashboard origin, for links back to the build. */
    publicOrigin: string
    /**
     * Static site hosting is on for the instance: where a site address opens, and what to call
     * a kind. The pull request comment then lists the sites of its newest commit.
     */
    sites?: notifyGit.Sites | undefined
    /** The instance secret, to open a connection's sealed credentials (token hosts). */
    authSecret?: string | undefined
  }

  export interface Sites {
    /** The full address of a site's hostname label. */
    originFor(label: string): string
    /** A site kind in words ("Storybook"). */
    kindLabel(kind: string): string
  }

  export type Result =
    | { status: 'skipped'; reason: string }
    | { status: 'notified' }
    /** Another job of the project is reporting right now: run this one again in a moment. */
    | { status: 'busy' }
}

/**
 * Reads the build's *current* state (not the state when the job was queued) and writes it as a
 * check run, plus the pull request's summary comment. Throws on GitHub errors, so the queue
 * retries; running it twice just writes the same thing again. The ids of the check and the comment are
 * stored the moment the host returns them, so a retry after a later step failed updates the same ones.
 */
export async function notifyGit(deps: notifyGit.Deps, job: Job): Promise<notifyGit.Result> {
  const buildId = typeof job.payload.buildId === 'string' ? job.payload.buildId : undefined
  if (!buildId) return { status: 'skipped', reason: 'malformed job' }
  const kinds = integrationRegistry.gitKinds()
  const first = await getGitTarget(deps.db, buildId, kinds)
  if (!first) return { status: 'skipped', reason: 'project is not linked to a repository' }
  const definition = integrationRegistry.get(first.kind)
  const provider = definition?.capabilities.git?.provider(contextOf(deps))
  if (!definition || !provider) {
    return { status: 'skipped', reason: `no ${first.kind} provider configured` }
  }

  // Jobs for one project run one at a time (lanes and worker processes both): two at once would
  // each create the build's check run and the pull request's comment, because neither has seen
  // the other's id yet. State is read inside the lock, so a job that waited writes the latest. The
  // lock is on a connection of its own, with no transaction open across the host's answers, and a job
  // that can't have it is put back instead of holding a lane.
  try {
    const { db } = deps
    const locked = await tryAdvisoryLock(
      db,
      `git-notify:${first.build.projectId}`,
      async (): Promise<notifyGit.Result> => {
        const target = await getGitTarget(db, buildId, kinds)
        if (!target) return { status: 'skipped', reason: 'project is not linked to a repository' }
        let credentials: string | undefined
        if (target.encryptedCredentials !== null) {
          credentials = deps.authSecret
            ? openSecret(deps.authSecret, target.encryptedCredentials)
            : undefined
          if (credentials === undefined) {
            return { status: 'skipped', reason: `${target.kind} credentials can't be opened` }
          }
        }
        const result = await notifyLocked({ ...deps, provider, credentials }, target)
        // GitHub accepted the calls again (the App was reinstalled): drop the warning.
        if (target.connectionNeedsAttention) {
          await clearInstallationNeedsAttention(db, target.kind, target.installationId)
        }
        return result
      },
    )
    return locked.ran ? locked.value : { status: 'busy' }
  } catch (err) {
    const reason = definition.needsAttention(err)
    if (!reason) throw err
    // Uninstalled or suspended, token revoked: retrying cannot help. Record it for the dashboard
    // and finish the job; the next build's job tries again, and clears the state once the host
    // answers.
    await deps.db.transaction((tx) =>
      flagInstallationAttention(tx, {
        kind: first.kind,
        installationId: first.installationId,
        reason,
      }),
    )
    return {
      status: 'skipped',
      reason: `${first.kind} connection ${first.installationId} was removed or suspended`,
    }
  }
}

/** What the definitions' git capabilities get: the instance, with any adapters a test swapped in. */
function contextOf(deps: notifyGit.Deps): IntegrationDefinition.Context {
  const stubs: Record<string, object> = {}
  for (const kind of deps.providers?.kinds() ?? []) {
    const provider = deps.providers?.get(kind)
    if (provider) stubs[kind] = provider
  }
  if (deps.github && !stubs.github) stubs.github = deps.github
  return {
    authSecret: deps.authSecret ?? '',
    publicOrigin: deps.publicOrigin,
    config: deps.context?.config ?? {},
    ...(deps.context?.fetch ? { fetch: deps.context.fetch } : {}),
    gitProviders: stubs,
  }
}

async function notifyLocked(
  deps: notifyGit.Deps & { provider: notifyGit.Provider; credentials: string | undefined },
  target: NonNullable<Awaited<ReturnType<typeof getGitTarget>>>,
): Promise<notifyGit.Result> {
  const reported = async (b: typeof target.build): Promise<ReportedBuild> => {
    const counts = await getBuildCounts(deps.db, b.id)
    const gate = await gateInputs(deps.db, b)
    return {
      number: b.number,
      name: b.name,
      status: b.status,
      conclusion: b.conclusion,
      reviewStatus: b.reviewStatus,
      prNumber: b.prNumber,
      errorMessage: b.errorMessage,
      counts,
      flakyOnly: gate.flakyOnly,
      ...(b.conclusion === 'no_changes' &&
      !gate.autoApproveNoChanges &&
      b.reviewStatus !== 'approved'
        ? { awaitsApproval: true }
        : {}),
      ...(b.status === 'complete' && b.conclusion === 'changes_detected'
        ? { review: await getBuildReviewSummary(deps.db, b.id) }
        : {}),
      url: `${deps.publicOrigin}/${target.workspaceSlug}/${target.projectSlug}/builds/${b.number}`,
    }
  }

  const mine = await reported(target.build)
  const { flakyBlocksMerge } = await gateInputs(deps.db, target.build)
  await setCheck(deps, target, mine, flakyBlocksMerge)

  // The comment is about the pull request's own commit, so a merge queue's build has only its check.
  if (
    target.build.prNumber !== null &&
    target.commentsEnabled &&
    !isMergeQueueBranch(target.build.branch)
  ) {
    const builds = await buildsForPrSummary(deps.db, target.build.projectId, target.build.prNumber)
    const body = prCommentBody(await Promise.all(builds.map(reported)), {
      sites: await hostedSites(deps, target, builds[0]?.commitSha),
    })
    const existing = await getPrCommentId(deps.db, target.build.projectId, target.build.prNumber)
    const commentId = await deps.provider.upsertComment(
      target.installationId,
      target.repoRef,
      target.build.prNumber,
      body,
      existing,
      deps.credentials,
    )
    if (commentId !== existing) {
      await setPrCommentId(deps.db, target.build.projectId, target.build.prNumber, commentId)
    }
  }
  return { status: 'notified' }
}

async function setCheck(
  deps: notifyGit.Deps & { provider: notifyGit.Provider; credentials: string | undefined },
  target: NonNullable<Awaited<ReturnType<typeof getGitTarget>>>,
  mine: ReportedBuild,
  flakyBlocksMerge: boolean,
): Promise<void> {
  const existingId = await getCheckRunId(deps.db, target.build.id)
  const id = await deps.provider.upsertCheckRun(
    target.installationId,
    target.repoRef,
    {
      sha: target.build.commitSha,
      report: checkReport(mine, {
        blockMergeOnChanges: target.blockMergeOnChanges,
        flakyBlocksMerge,
      }),
      detailsUrl: mine.url,
      ...(existingId ? { existingId } : {}),
    },
    deps.credentials,
  )
  if (id) await setCheckRunId(deps.db, target.build.id, id, buildStateKey(target.build))
}

/**
 * The sites uploaded for the pull request's newest commit, as the comment lists them: only when
 * the instance hosts sites and the project has it switched on. Commit addresses only: they name
 * exactly what this commit built.
 */
async function hostedSites(
  deps: notifyGit.Deps,
  target: NonNullable<Awaited<ReturnType<typeof getGitTarget>>>,
  commitSha: string | undefined,
): Promise<ReportedSite[]> {
  const sites = deps.sites
  if (!sites || !target.staticHostingEnabled || !commitSha) return []
  const rows = await sitesForCommit(deps.db, target.build.projectId, commitSha)
  return rows.flatMap((row) =>
    row.commitLabel
      ? [
          {
            name: row.name,
            kindLabel: sites.kindLabel(row.kind),
            url: sites.originFor(row.commitLabel),
          },
        ]
      : [],
  )
}
