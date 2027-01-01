import { MERGE_QUEUE_BRANCH_PREFIX } from '@circi/core'
import { and, desc, eq, gte, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm'

import { getGitMapping, type GitKinds, type GitLink } from '#queries/git-links.ts'
import {
  buildChecks,
  builds,
  integrationProjects,
  integrations,
  jobs,
  workspace,
  prComments,
  projects,
  providerDeliveries,
} from '#schema/index.ts'
import { type FlaggedConnection, flaggedConnectionColumns } from '#shared/flagged-connection.ts'
import { workspaceIsLive } from '#shared/session-method.ts'
import type { Database } from '#src/client.ts'
import type { Build } from '#src/types.ts'

import { enqueueJob } from './jobs.ts'

/**
 * Git host integration (PLAN §7.4): which projects report to which repository, the jobs that
 * push build state to it, and the bookkeeping that keeps updates idempotent. A git host is an
 * integration (`integrations`) and a project's repository is its `integration_projects` row for
 * it (`external_ref` is the repository). Which kinds are git hosts is the registry's knowledge
 * (`integrationRegistry.gitKinds()` in `@circi/integrations`); callers pass `kinds`.
 */

export const GIT_NOTIFY_QUEUE = 'git-notify'

/** Stops a project reporting to any git host (the repository mapping goes; the connection stays). */
export async function unlinkProject(
  db: Database,
  projectId: string,
  kinds: GitKinds,
): Promise<void> {
  if (kinds.length === 0) return
  await db.delete(integrationProjects).where(
    and(
      eq(integrationProjects.projectId, projectId),
      inArray(
        integrationProjects.integrationId,
        db
          .select({ id: integrations.id })
          .from(integrations)
          .where(inArray(integrations.kind, [...kinds])),
      ),
    ),
  )
}

/**
 * Records that the host no longer accepts this connection (a GitHub installation uninstalled or
 * suspended, a revoked token), on every workspace's connection of that `kind` to it. A connection
 * already flagged keeps the time of its first failure and only takes the newer reason. Returns the connections that were working until now (the caller
 * tells their workspaces once; one that was already flagged is not in the list).
 */
export async function markInstallationNeedsAttention(
  db: Database,
  kind: string,
  externalId: string,
  reason: string,
  now: Date = new Date(),
): Promise<FlaggedConnection[]> {
  const which = and(eq(integrations.kind, kind), eq(integrations.externalId, externalId))
  const flagged = await db
    .update(integrations)
    .set({
      needsAttention: true,
      needsAttentionReason: reason,
      needsAttentionAt: now,
    })
    .where(and(which, eq(integrations.needsAttention, false)))
    .returning(flaggedConnectionColumns)
  await db
    .update(integrations)
    .set({ needsAttentionReason: reason })
    .where(and(which, eq(integrations.needsAttention, true)))
  return flagged
}

/** Clears the state above, after a call to the host succeeded. */
export async function clearInstallationNeedsAttention(
  db: Database,
  kind: string,
  externalId: string,
): Promise<void> {
  await db
    .update(integrations)
    .set({ needsAttention: false, needsAttentionReason: null, needsAttentionAt: null })
    .where(
      and(
        eq(integrations.kind, kind),
        eq(integrations.externalId, externalId),
        eq(integrations.needsAttention, true),
      ),
    )
}

export namespace getGitTarget {
  /** Everything the notify job needs to report a build. */
  export interface Target extends GitLink {
    /** The connection (integration) the project reports through. */
    integrationId: string
    /** The connection's `kind`: which provider reports this build. */
    kind: string
    /** Sealed credentials of a token-based host (null for GitHub). */
    encryptedCredentials: string | null
    build: Build
    workspaceSlug: string
    projectSlug: string
    projectName: string
    blockMergeOnChanges: boolean
    commentsEnabled: boolean
    /** The project hosts static sites: the pull request comment lists a commit's. */
    staticHostingEnabled: boolean
    /** The connection is marked as unusable; a successful notify clears it. */
    connectionNeedsAttention: boolean
  }
}

export async function getGitTarget(
  db: Database,
  buildId: string,
  kinds: GitKinds,
): Promise<getGitTarget.Target | undefined> {
  if (kinds.length === 0) return undefined
  const [row] = await db
    .select({
      build: builds,
      workspaceSlug: workspace.slug,
      projectSlug: projects.slug,
      projectName: projects.name,
      block: projects.blockMergeOnChanges,
      hosting: projects.staticHostingEnabled,
      repoRef: integrationProjects.externalRef,
      integrationId: integrations.id,
      installationId: integrations.externalId,
      kind: integrations.kind,
      credentials: integrations.encryptedCredentials,
      attention: integrations.needsAttention,
    })
    .from(builds)
    .innerJoin(projects, eq(projects.id, builds.projectId))
    .innerJoin(workspace, eq(workspace.id, projects.workspaceId))
    .innerJoin(integrationProjects, eq(integrationProjects.projectId, projects.id))
    .innerJoin(integrations, eq(integrations.id, integrationProjects.integrationId))
    .where(and(eq(builds.id, buildId), inArray(integrations.kind, [...kinds])))
    .orderBy(integrationProjects.createdAt)
    .limit(1)
  if (!row) return undefined
  return {
    build: row.build,
    workspaceSlug: row.workspaceSlug,
    projectSlug: row.projectSlug,
    projectName: row.projectName,
    blockMergeOnChanges: row.block,
    commentsEnabled: true,
    staticHostingEnabled: row.hosting,
    connectionNeedsAttention: row.attention,
    repoRef: row.repoRef,
    integrationId: row.integrationId,
    installationId: row.installationId,
    kind: row.kind,
    encryptedCredentials: row.credentials,
  }
}

/** What a check shows of its build, as one comparable value (`build_checks.reported_state`). */
export const buildStateKey = (
  build: Pick<Build, 'status' | 'conclusion' | 'reviewStatus'>,
): string => `${build.status}:${build.conclusion ?? '-'}:${build.reviewStatus}`

/** `buildStateKey` of the `builds` row, in SQL. */
const buildStateSql = sql`${builds.status} || ':' || coalesce(${builds.conclusion}, '-') || ':' || ${builds.reviewStatus}`

/**
 * Queues a "tell the git host" job when the build's project is linked to a repository. Call it
 * inside the transaction that changed the build. One job per distinct state, so a change that
 * lands while an older job runs still gets reported. `variant` tells apart changes the build's
 * own state doesn't show (a site uploaded for its commit, a snapshot decided): the job reads the
 * current state either way, but a job already running has read it before the change.
 */
export async function queueGitNotify(
  db: Database,
  build: Pick<Build, 'id' | 'projectId' | 'status' | 'conclusion' | 'reviewStatus'>,
  kinds: GitKinds,
  variant?: string,
): Promise<void> {
  if (!(await getGitMapping(db, build.projectId, kinds))) return
  await enqueueJob(db, {
    queue: GIT_NOTIFY_QUEUE,
    payload: { buildId: build.id },
    dedupeKey: `git-notify:${build.id}:${buildStateKey(build)}${variant ? `:${variant}` : ''}`,
  })
}

/**
 * Refreshes the pull request comments that list a commit's sites: one `git-notify` job for the
 * newest build of each pull request that has this commit (the job rewrites the whole comment
 * from the current state). Call it inside the transaction that stored the site. `commitSha` may
 * be abbreviated like a build's.
 */
export async function queueGitNotifyForCommit(
  db: Database,
  input: { projectId: string; commitSha: string },
  kinds: GitKinds,
  variant: string,
): Promise<void> {
  const sha = input.commitSha.toLowerCase()
  if (sha.length < 7 || !(await getGitMapping(db, input.projectId, kinds))) return
  const rows = await db
    .select()
    .from(builds)
    .where(
      and(
        eq(builds.projectId, input.projectId),
        isNotNull(builds.prNumber),
        sql`(starts_with(lower(${builds.commitSha}), ${sha}) or starts_with(${sha}, lower(${builds.commitSha})))`,
      ),
    )
    .orderBy(desc(builds.number))
  const seen = new Set<number>()
  for (const build of rows) {
    if (build.prNumber === null || seen.has(build.prNumber)) continue
    seen.add(build.prNumber)
    // eslint-disable-next-line no-await-in-loop -- a few pull requests, one transaction
    await queueGitNotify(db, build, kinds, variant)
  }
}

/** The variant of a job `listStaleChecks` led to; its dedupe key ends with it. */
export const STALE_CHECK_VARIANT = 'sweep'

/** How many of a project's newest builds the sweep looks at, and how old they may be. */
const STALE_CHECK_BUILDS = 200
const STALE_CHECK_DAYS = 7

/**
 * Builds whose check on the git host doesn't show their current state, and that no job is about to
 * update: every attempt failed (a long outage of the host), so nothing else would correct a check a
 * merge waits for. Only recent builds of projects with a working connection, and only builds from
 * after the repository was connected.
 *
 * Checks reported by a release that didn't record the state (`reported_state` is null) are left
 * alone. A build the sweep queued before and that is still behind waits longer each time (15
 * minutes, doubling), so one the host always refuses costs a few calls, not one every pass.
 */
export async function listStaleChecks(
  db: Database,
  kinds: GitKinds,
  options: { now?: Date; limit?: number } = {},
): Promise<Build[]> {
  if (kinds.length === 0) return []
  const now = options.now ?? new Date()
  const linked = await db
    .select({
      projectId: projects.id,
      newest: projects.buildCounter,
      since: sql<string>`min(${integrationProjects.createdAt})`,
    })
    .from(projects)
    .innerJoin(integrationProjects, eq(integrationProjects.projectId, projects.id))
    .innerJoin(integrations, eq(integrations.id, integrationProjects.integrationId))
    .where(
      and(
        inArray(integrations.kind, [...kinds]),
        eq(integrations.needsAttention, false),
        workspaceIsLive(projects.workspaceId),
      ),
    )
    .groupBy(projects.id)
  const stale: Build[] = []
  for (const { projectId, newest, since } of linked) {
    // eslint-disable-next-line no-await-in-loop -- one indexed read per project, never every build
    const rows = await db
      .select({ build: builds })
      .from(builds)
      .leftJoin(buildChecks, eq(buildChecks.buildId, builds.id))
      .where(
        and(
          eq(builds.projectId, projectId),
          gte(builds.number, newest - STALE_CHECK_BUILDS + 1),
          gte(builds.createdAt, new Date(now.getTime() - STALE_CHECK_DAYS * 86_400_000)),
          inArray(builds.status, ['processing', 'complete', 'error']),
          or(
            and(
              isNull(buildChecks.buildId),
              sql`coalesce(${builds.finalizedAt}, ${builds.createdAt}) > ${since}::timestamptz`,
            ),
            // Null (not recorded) compares as unknown, so it is left out.
            ne(buildChecks.reportedState, buildStateSql),
          ),
        ),
      )
      .orderBy(desc(builds.number))
    stale.push(...rows.map((r) => r.build))
  }
  if (stale.length === 0) return []
  const buildIdOf = sql<string>`${jobs.payload} ->> 'buildId'`
  const attempts = await db
    .select({
      buildId: buildIdOf,
      active: sql<boolean>`bool_or(${jobs.status} in ('pending', 'running'))`,
      sweeps: sql<number>`(count(*) filter (where ${jobs.dedupeKey} like ${`%:${STALE_CHECK_VARIANT}`}))::int`,
      last: sql<string | null>`max(${jobs.finishedAt})`,
    })
    .from(jobs)
    .where(
      and(
        eq(jobs.queue, GIT_NOTIFY_QUEUE),
        inArray(
          buildIdOf,
          stale.map((b) => b.id),
        ),
      ),
    )
    .groupBy(buildIdOf)
  const tried = new Map(attempts.map((a) => [a.buildId, a]))
  return stale
    .filter((build) => {
      const jobsOf = tried.get(build.id)
      if (!jobsOf) return true
      if (jobsOf.active) return false
      if (jobsOf.sweeps === 0 || jobsOf.last === null) return true
      const waitMs = 15 * 60_000 * 2 ** (jobsOf.sweeps - 1)
      return new Date(jobsOf.last).getTime() + waitMs <= now.getTime()
    })
    .slice(0, options.limit ?? 100)
}

export async function getCheckRunId(db: Database, buildId: string): Promise<string | undefined> {
  const [row] = await db.select().from(buildChecks).where(eq(buildChecks.buildId, buildId))
  return row?.checkRunId
}

export async function setCheckRunId(
  db: Database,
  buildId: string,
  checkRunId: string,
  /** The state the check now shows (`buildStateKey`). */
  reportedState: string | null = null,
): Promise<void> {
  await db
    .insert(buildChecks)
    .values({ buildId, checkRunId, reportedState })
    .onConflictDoUpdate({ target: buildChecks.buildId, set: { checkRunId, reportedState } })
}

export async function getPrCommentId(
  db: Database,
  projectId: string,
  prNumber: number,
): Promise<string | undefined> {
  const [row] = await db
    .select()
    .from(prComments)
    .where(and(eq(prComments.projectId, projectId), eq(prComments.prNumber, prNumber)))
  return row?.commentId
}

export async function setPrCommentId(
  db: Database,
  projectId: string,
  prNumber: number,
  commentId: string,
): Promise<void> {
  await db
    .insert(prComments)
    .values({ projectId, prNumber, commentId })
    .onConflictDoUpdate({ target: [prComments.projectId, prComments.prNumber], set: { commentId } })
}

/** Records a webhook delivery; false when it was already handled. */
export async function claimDelivery(db: Database, deliveryId: string): Promise<boolean> {
  const rows = await db
    .insert(providerDeliveries)
    .values({ deliveryId })
    .onConflictDoNothing()
    .returning({ id: providerDeliveries.deliveryId })
  return rows.length > 0
}

/** Forgets a claimed delivery, so the host can send it again. */
export async function releaseDelivery(db: Database, deliveryId: string): Promise<void> {
  await db.delete(providerDeliveries).where(eq(providerDeliveries.deliveryId, deliveryId))
}

/** The build a check run belongs to, with its project (for who may review it). */
export async function findBuildByCheckRun(
  db: Database,
  checkRunId: string,
): Promise<Build | undefined> {
  const [row] = await db
    .select({ build: builds })
    .from(buildChecks)
    .innerJoin(builds, eq(builds.id, buildChecks.buildId))
    .where(eq(buildChecks.checkRunId, checkRunId))
  return row?.build
}

/**
 * The builds of a pull request's newest commit (one per build name), newest first. Builds of a
 * merge queue don't count: they have the pull request's number, but not a commit of it.
 */
export async function latestBuildsForPr(
  db: Database,
  projectId: string,
  prNumber: number,
): Promise<Build[]> {
  const ofPullRequest = and(
    eq(builds.projectId, projectId),
    eq(builds.prNumber, prNumber),
    sql`starts_with(${builds.branch}, ${MERGE_QUEUE_BRANCH_PREFIX}) is not true`,
  )
  const [newest] = await db
    .select()
    .from(builds)
    .where(ofPullRequest)
    .orderBy(desc(builds.number))
    .limit(1)
  if (!newest) return []
  return db
    .select()
    .from(builds)
    .where(and(ofPullRequest, eq(builds.commitSha, newest.commitSha)))
    .orderBy(desc(builds.number))
}

/** All of a pull request's builds' newest-per-name rows, for the summary comment. */
export async function buildsForPrSummary(
  db: Database,
  projectId: string,
  prNumber: number,
): Promise<Build[]> {
  return latestBuildsForPr(db, projectId, prNumber)
}

export namespace findGitProjects {
  export interface Row {
    id: string
    workspaceId: string
    integrationId: string
    /** The connection's external id (the GitHub installation, the Bitbucket workspace…). */
    externalId: string
    /** The connection's sealed credentials, to answer on the pull request. */
    encryptedCredentials: string | null
    /** The host reports about this repository through the integration's own webhook address. */
    hasOwnWebhook: boolean
  }
}

/**
 * Projects linked to a repository on a host's connection, for webhooks that name the repository
 * and where it lives but not our connection: `connection` is the external id, or the start of it
 * (GitLab: `host#`). Compared case-insensitively, as the hosts do. With `integrationId`, only that
 * integration's projects.
 */
export async function findGitProjects(
  db: Database,
  kind: string,
  connection: { externalId: string } | { externalIdPrefix: string },
  repoRef: string,
  integrationId?: string,
): Promise<findGitProjects.Row[]> {
  const matches =
    'externalId' in connection
      ? sql`lower(${integrations.externalId}) = ${connection.externalId.toLowerCase()}`
      : sql`starts_with(lower(${integrations.externalId}), ${connection.externalIdPrefix.toLowerCase()})`
  return db
    .select({
      id: projects.id,
      workspaceId: projects.workspaceId,
      integrationId: integrations.id,
      externalId: integrations.externalId,
      encryptedCredentials: integrations.encryptedCredentials,
      hasOwnWebhook: sql<boolean>`${integrationProjects.ownWebhookAt} is not null`,
    })
    .from(integrationProjects)
    .innerJoin(integrations, eq(integrations.id, integrationProjects.integrationId))
    .innerJoin(projects, eq(projects.id, integrationProjects.projectId))
    .where(
      and(
        eq(integrations.kind, kind),
        matches,
        integrationId === undefined ? undefined : eq(integrations.id, integrationId),
        sql`lower(${integrationProjects.externalRef}) = ${repoRef.toLowerCase()}`,
        // A deleted workspace's projects hear nothing from the host.
        workspaceIsLive(projects.workspaceId),
      ),
    )
}

/** How old a build may be to be matched to a pull request by its branch name alone. */
const PULL_REQUEST_BRANCH_DAYS = 7

/**
 * Gives builds a pull request number the host now knows: builds of the project that don't have one
 * yet and were made for the pull request's newest commit (`commitSha` may be abbreviated, as
 * Bitbucket sends it), or recently for its source branch.
 *
 * A default-branch build is never a pull request's, even when the pull request is from that branch
 * (`main` into `production`): the number would take away its place as a baseline and its automatic
 * approval. For a pull request from a fork only the commit counts, since a branch of the same name
 * here is another branch. Returns how many builds changed.
 */
export async function linkBuildsToPullRequest(
  db: Database,
  input: linkBuildsToPullRequest.Input,
): Promise<number> {
  const sha = input.commitSha?.toLowerCase() ?? ''
  const matches = [
    ...(sha.length >= 7 ? [sql`starts_with(lower(${builds.commitSha}), ${sha})`] : []),
    ...(input.branch && !input.fork
      ? [
          and(
            eq(builds.branch, input.branch),
            gte(builds.createdAt, sql`now() - make_interval(days => ${PULL_REQUEST_BRANCH_DAYS})`),
          ),
        ]
      : []),
  ]
  if (matches.length === 0) return 0
  const defaultBranch = db
    .select({ name: projects.defaultBranch })
    .from(projects)
    .where(eq(projects.id, input.projectId))
  const rows = await db
    .update(builds)
    .set({ prNumber: input.prNumber })
    .where(
      and(
        eq(builds.projectId, input.projectId),
        isNull(builds.prNumber),
        or(...matches),
        sql`${builds.branch} is distinct from (${defaultBranch})`,
      ),
    )
    .returning({ id: builds.id })
  return rows.length
}
export namespace linkBuildsToPullRequest {
  export interface Input {
    projectId: string
    prNumber: number
    /** The pull request's newest commit. */
    commitSha?: string
    /** Its source branch. */
    branch?: string
    /** The source branch is in another repository. */
    fork?: boolean
  }
}

/**
 * Publishing a site from a GitHub Actions artifact: one job per workflow run attempt of a project.
 *
 * Rolling deploys: a new queue name. A worker only claims the queues its own handler table knows,
 * so an old worker never touches these rows; they wait (pending) until a new worker runs, and an
 * old server simply ignores the `workflow_run` webhook that would have queued them. No payload
 * key is ever renamed: a new one is added as optional.
 */
export const SITE_ARTIFACT_QUEUE = 'site-artifact'

export namespace enqueueSiteArtifact {
  export interface Payload {
    projectId: string
    /** The git host's kind (`github`) and its connection, to download the artifact. */
    kind: string
    externalId: string
    repo: string
    runId: string
    runAttempt: number
    headSha: string
    headBranch?: string
    prNumber?: number
    fork: boolean
  }
}

/** Queues the import; a duplicate of one still pending or running is dropped. */
export async function enqueueSiteArtifact(
  db: Database,
  payload: enqueueSiteArtifact.Payload,
): Promise<void> {
  await enqueueJob(db, {
    queue: SITE_ARTIFACT_QUEUE,
    payload: { ...payload },
    dedupeKey: `site-artifact:${payload.projectId}:${payload.runId}:${payload.runAttempt}`,
    maxAttempts: 5,
  })
}
