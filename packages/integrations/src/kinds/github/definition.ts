import { asRecord, INSTALLATION_ID_RE } from '@circi/core'
import { z } from 'zod'

import { headerValue } from '#src/git/provider.ts'
import { titled } from '#src/git/pull-request-title.ts'
import { ignoredReply, parseCommand, RERUN_UNDECIDED_REPLY } from '#src/git/render.ts'
import { connectFailure, revokedAttention, str, stubbed } from '#src/git/support.ts'
import { defineIntegration } from '#src/sdk/define.ts'
import type { IntegrationDefinition } from '#src/sdk/definition.ts'
import { AdminCheckIncompleteError, InvalidInputError } from '#src/sdk/errors.ts'

import {
  GithubAdminCheckError,
  GithubApiError,
  GithubApp,
  GithubArtifactTooLargeError,
  GithubInstallationRevokedError,
} from './client.ts'

/**
 * GitHub, through the instance's GitHub App. A connection is one installation of the App on an
 * account or organisation (its id is the external id); the App's own credentials are instance
 * configuration (`GITHUB_APP_*`), so a connection keeps no secret (`secretless`). A project maps
 * to one repository of the installation. Builds show as a check run with Approve and Reject
 * buttons plus one summary comment; the App's webhook (`/webhooks/github`) brings pull requests,
 * `/circi` commands and the buttons.
 *
 * Connecting names an installation id, so it is checked with GitHub (a token is minted and the
 * repositories listed: the App must really be installed there), the person connecting it must
 * administer it on GitHub or be an instance admin (`isAdministeredBy`), and no other workspace of
 * the instance may use it.
 */

const apps = new WeakMap<object, GithubApp>()

/** The App for this instance (one per configuration, so its installation tokens are reused). */
function githubApp(ctx: IntegrationDefinition.Context): GithubApp | undefined {
  const stub = stubbed<GithubApp>(ctx, 'github')
  if (stub) return stub
  const config = ctx.config.github
  if (!config) return undefined
  const options = { ...config, ...(ctx.fetch ? { fetch: ctx.fetch } : {}) }
  if (ctx.fetch) return new GithubApp(options)
  let app = apps.get(config)
  if (!app) {
    app = new GithubApp(options)
    apps.set(config, app)
  }
  return app
}

const REVOKED =
  'The GitHub App was removed or suspended. Reinstall or unsuspend it on GitHub, then save a repository again.'

const REPO_RE = /^[\w.-]+\/[\w.-]+$/

const LINK_HELP = (origin: string) =>
  `I couldn't tell who you are in CirCI. Sign in at ${origin} with GitHub (Account and sessions → link GitHub) using a member of this project's workspace, then try again.`

const repoOf = (p: Record<string, unknown>): IntegrationDefinition.GitRepo | undefined => {
  const installation = str(asRecord(p.installation).id)
  const ref = str(asRecord(p.repository).full_name)
  return installation && ref ? { ref, connection: { externalId: installation } } : undefined
}

function events(
  headers: Readonly<Record<string, string | string[] | undefined>>,
  p: Record<string, unknown>,
): IntegrationDefinition.GitEvent[] {
  const event = headerValue(headers, 'x-github-event')
  if (event === 'check_run') {
    if (p.action !== 'requested_action') return []
    const identifier = str(asRecord(p.requested_action).identifier)
    const checkRunId = str(asRecord(p.check_run).id)
    if ((identifier !== 'approve' && identifier !== 'reject') || !checkRunId) return []
    const sender = asRecord(p.sender)
    const repo = repoOf(p)
    return [
      {
        type: 'check_action',
        action: identifier,
        checkRunId,
        ...(repo ? { repo } : {}),
        actor: { accountId: str(sender.id) ?? '', login: str(sender.login) ?? '' },
      },
    ]
  }
  if (event === 'installation') {
    const installation = str(asRecord(p.installation).id)
    if (!installation) return []
    const connection = { externalId: installation }
    if (p.action === 'deleted' || p.action === 'suspend') {
      return [{ type: 'connection', connection, state: 'revoked', reason: REVOKED }]
    }
    if (p.action === 'created' || p.action === 'unsuspend') {
      return [{ type: 'connection', connection, state: 'restored' }]
    }
    return []
  }
  if (event === 'pull_request') {
    if (p.action === 'closed') {
      const number = Number(asRecord(p.pull_request).number)
      const repo = repoOf(p)
      if (!Number.isInteger(number) || !repo) return []
      return [
        {
          type: 'pull_request_closed',
          repo,
          number,
          merged: asRecord(p.pull_request).merged === true,
        },
      ]
    }
    // An edit matters only when it changed the title.
    const retitled = p.action === 'edited' && 'title' in asRecord(p.changes)
    if (
      p.action !== 'opened' &&
      p.action !== 'reopened' &&
      p.action !== 'synchronize' &&
      !retitled
    ) {
      return []
    }
    const pr = asRecord(p.pull_request)
    const author = asRecord(pr.user)
    const login = str(author.login)
    const number = Number(pr.number)
    const repo = repoOf(p)
    if (!login || !Number.isInteger(number) || !repo) return []
    const accountId = str(author.id)
    const title = str(pr.title)
    return [
      {
        type: 'pull_request',
        repo,
        number,
        author: { login, ...(accountId ? { accountId } : {}) },
        ...titled(title, pr.updated_at),
      },
    ]
  }
  if (event === 'workflow_run') {
    // Only a run that finished well has an artifact worth publishing.
    if (p.action !== 'completed') return []
    const run = asRecord(p.workflow_run)
    if (run.conclusion !== 'success') return []
    const runId = str(run.id)
    const headSha = str(run.head_sha)
    const repo = repoOf(p)
    if (!runId || !headSha || !repo) return []
    const attempt = Number(run.run_attempt)
    const branch = str(run.head_branch)
    const pulls = Array.isArray(run.pull_requests) ? run.pull_requests : []
    const prNumber = Number(asRecord(pulls[0]).number)
    const headRepo = str(asRecord(run.head_repository).full_name)
    return [
      {
        type: 'workflow_run',
        repo,
        runId,
        runAttempt: Number.isInteger(attempt) && attempt > 0 ? attempt : 1,
        headSha,
        ...(branch ? { headBranch: branch } : {}),
        ...(Number.isInteger(prNumber) && prNumber > 0 ? { prNumber } : {}),
        fork: headRepo !== undefined && headRepo.toLowerCase() !== repo.ref.toLowerCase(),
      },
    ]
  }
  if (event === 'issue_comment') {
    if (p.action !== 'created') return []
    const issue = asRecord(p.issue)
    if (!issue.pull_request) return []
    const comment = asRecord(p.comment)
    const user = asRecord(comment.user)
    if (str(user.type) === 'Bot') return []
    const command = parseCommand(str(comment.body) ?? '')
    const repo = repoOf(p)
    const number = Number(issue.number)
    const commentId = str(comment.id)
    if (!command || !repo || !Number.isInteger(number) || !commentId) return []
    return [
      {
        type: 'command',
        repo,
        number,
        command,
        commentId,
        actor: { accountId: str(user.id) ?? '', login: str(user.login) ?? '' },
      },
    ]
  }
  return []
}

export const github = defineIntegration({
  id: 'github',
  group: 'git',
  name: 'GitHub',
  description:
    'A check on the pull request with Approve and Reject buttons, one summary comment, and /circi commands.',
  logo: 'github',
  secretless: true,
  replaceOnReconnect: true,
  exclusive: { account: true, project: 'group' },
  credentials: z.strictObject({
    installationId: z
      .string()
      .trim()
      .regex(INSTALLATION_ID_RE, 'The installation ID is a number')
      .meta({
        label: 'GitHub App installation ID',
        description:
          "Install the CirCI GitHub App on your account or organisation, then paste the number at the end of the installation's settings address on GitHub.",
        placeholder: '12345678',
      }),
  }),

  available: (ctx) => githubApp(ctx) !== undefined,

  // GitHub's `setup_url` return: `?installation_id=…&setup_action=install|update`.
  setup: (query) => (query.installation_id ? { installationId: query.installation_id } : undefined),

  async connect(input, ctx) {
    const app = githubApp(ctx)
    if (!app) throw new InvalidInputError('This instance has no GitHub App configured')
    try {
      await app.listRepositories(input.installationId)
    } catch (err) {
      throw connectFailure('GitHub', err, {
        revoked: "The GitHub App isn't installed with that installation ID",
        revokedIsNotFound: true,
      })
    }
    return {
      externalId: input.installationId,
      displayName: `Installation ${input.installationId}`,
      credentials: '',
    }
  },

  async isAdministeredBy(installationId, accountIds, ctx) {
    try {
      return (await githubApp(ctx)?.isAdministeredBy(installationId, accountIds)) ?? false
    } catch (err) {
      if (err instanceof GithubAdminCheckError) {
        throw new AdminCheckIncompleteError(
          'This installation has too many repositories for CirCI to check that you administer them all. Ask an instance admin to connect it.',
          { cause: err },
        )
      }
      throw connectFailure('GitHub', err, {
        revoked: "The GitHub App isn't installed with that installation ID",
        revokedIsNotFound: true,
      })
    }
  },

  needsAttention: revokedAttention(REVOKED),

  events: [],

  capabilities: {
    runArtifacts: {
      async branchTip(input, ctx) {
        // Best effort: a failure just means the branch address isn't moved by guesswork.
        return (
          (await githubApp(ctx)
            ?.branchTip(input.connection.externalId, input.repo, input.branch)
            .catch(() => null)) ?? null
        )
      },
      async fetch(input, ctx) {
        const app = githubApp(ctx)
        if (!app) return { status: 'denied', message: 'This instance has no GitHub App configured' }
        const { externalId } = input.connection
        try {
          const artifacts = await app.listRunArtifacts(externalId, input.repo, input.runId)
          const found = artifacts.find((a) => a.name === input.name)
          if (!found) return { status: 'missing', available: artifacts.map((a) => a.name) }
          if (found.expired) return { status: 'expired' }
          if (found.sizeInBytes > input.maxBytes) {
            return { status: 'too_large', bytes: found.sizeInBytes }
          }
          const data = await app.downloadArtifact(externalId, input.repo, found.id, input.maxBytes)
          return { status: 'found', artifactId: String(found.id), data }
        } catch (err) {
          if (err instanceof GithubArtifactTooLargeError) {
            return { status: 'too_large', bytes: err.bytes }
          }
          if (err instanceof GithubInstallationRevokedError) {
            return { status: 'denied', message: REVOKED }
          }
          // A refusal from GitHub (the App lacks Actions: read) or an artifact that is gone is
          // permanent; a server error or rate limit is worth another try, so it throws.
          if (err instanceof GithubApiError && (err.status === 403 || err.status === 404)) {
            return {
              status: 'denied',
              message:
                err.status === 403
                  ? "GitHub refused to list the run's artifacts. The GitHub App needs the Actions: read permission; add it in the App's settings and accept the new permissions on the installation"
                  : 'GitHub has no such run or artifact (it may have been deleted)',
            }
          }
          throw err
        }
      },
    },
    git: {
      provider: (ctx) => githubApp(ctx),
      webhook: {
        deliveryId: (headers) => headerValue(headers, 'x-github-delivery') ?? null,
        events,
      },
      async respond(input, ctx) {
        const app = githubApp(ctx)
        const { event, connection } = input
        const repo = event.repo?.ref
        if (!app || !repo) return
        const help = LINK_HELP(ctx.publicOrigin)
        if (event.type === 'check_action') {
          if (input.outcome === 'acted') return
          // The check itself says why (a build with no pull request has no comment to put it in).
          await app.noteOnCheckRun(
            connection.externalId,
            repo,
            event.checkRunId,
            input.outcome === 'refused'
              ? { title: 'Not allowed', summary: help }
              : {
                  title: 'Nothing to decide',
                  summary: ignoredReply(event.action, input.reason),
                },
          )
          const pr = input.prNumber
          if (input.outcome === 'refused' && pr !== undefined) {
            await app.reply(connection.externalId, repo, pr, help)
          }
          return
        }
        if (!event.commentId) return
        if (input.outcome === 'acted') {
          await app.react(connection.externalId, repo, event.commentId, '+1')
          if (input.undecided) {
            await app.reply(connection.externalId, repo, event.number, RERUN_UNDECIDED_REPLY)
          }
        } else if (input.outcome === 'refused') {
          await app.reply(connection.externalId, repo, event.number, help)
        } else {
          await app.react(connection.externalId, repo, event.commentId, '-1')
          await app.reply(
            connection.externalId,
            repo,
            event.number,
            ignoredReply(event.command, input.reason),
          )
        }
      },
    },
  },

  mapping: {
    description:
      'Choose the repository each project reports to. Builds show up on the pull request as a check with Approve and Reject buttons, and as one summary comment.',
    target: {
      label: 'Repository',
      kind: 'repository',
      placeholder: 'acme/web',
      validate: (ref) => (REPO_RE.test(ref) ? null : 'Use owner/name, e.g. acme/web'),
    },
  },
})
