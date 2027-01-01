import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import { type GitProvider, headerValue, ProviderApiError } from '#src/git/provider.ts'
import { HELP_COMMENT_MARKER, PR_COMMENT_MARKER } from '#src/git/render.ts'
import { createHttpClient } from '#src/http.ts'

/**
 * Bitbucket Cloud, through a workspace or repository access token (or an app password with its
 * username). One connection is one workspace (`externalId` is its slug); the token is the
 * connection's own credential, passed to every call as the sealed-then-opened `credentials`
 * string (`BitbucketCredentials`, as JSON). Statuses go on the commit, the summary is one comment
 * on the pull request.
 */

export interface BitbucketOptions {
  /** Default `https://api.bitbucket.org/2.0`. */
  apiUrl?: string
  /** The secret of the shared webhook address (`X-Hub-Signature`), for `verifyWebhook`. */
  webhookSecret?: string
  /** Replaceable in tests. */
  fetch?: typeof fetch
}

export interface BitbucketCredentials {
  /** An access token, or the app password when `username` is given. */
  token: string
  /** Set for an app password: sent as basic authentication. */
  username?: string
}

/** The text sealed into `integrations.encrypted_credentials`. */
export const serializeBitbucketCredentials = (c: BitbucketCredentials): string => JSON.stringify(c)

const DEFAULT_API = 'https://api.bitbucket.org/2.0'

const text = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : undefined
const obj = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value)) : {}

function parseCredentials(credentials: string | undefined): BitbucketCredentials {
  let parsed: Record<string, unknown> = {}
  try {
    parsed = credentials ? obj(JSON.parse(credentials)) : {}
  } catch {
    parsed = {}
  }
  const token = text(parsed.token)
  if (!token) throw new ProviderApiError(400, 'This Bitbucket connection has no credentials')
  const username = text(parsed.username)
  return username ? { token, username } : { token }
}

/** Bitbucket signs each delivery body when the webhook has a secret: `X-Hub-Signature: sha256=<hex>`. */
export function verifyBitbucketSignature(
  secret: string,
  rawBody: Buffer | string,
  header: string | undefined,
): boolean {
  if (!header?.startsWith('sha256=')) return false
  const expected = createHmac('sha256', secret).update(rawBody).digest()
  const given = Buffer.from(header.slice('sha256='.length), 'hex')
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** Verifies Bitbucket's webhook signature header; the part of the adapter a webhook route needs. */
export function bitbucketWebhookVerifier(secret: string): Pick<GitProvider, 'verifyWebhook'> {
  return {
    verifyWebhook: (rawBody, headers) =>
      verifyBitbucketSignature(secret, rawBody, headerValue(headers, 'x-hub-signature')),
  }
}

/** The status key for a build name: unique per name, within Bitbucket's 40 characters. */
export const bitbucketStatusKey = (name: string) =>
  `circi-${createHash('sha256').update(name).digest('hex').slice(0, 24)}`

type BuildState = 'SUCCESSFUL' | 'FAILED' | 'INPROGRESS'

const stateOf = (report: GitProvider.StatusInput['report']): BuildState =>
  report.status === 'in_progress'
    ? 'INPROGRESS'
    : report.conclusion === 'success' || report.conclusion === 'neutral'
      ? 'SUCCESSFUL'
      : 'FAILED'

const repoPath = (repo: string) => repo.split('/').map(encodeURIComponent).join('/')

export class BitbucketCloud implements GitProvider {
  readonly kind = 'bitbucket'
  readonly #options: BitbucketOptions

  constructor(options: BitbucketOptions = {}) {
    this.#options = options
  }

  async #call(
    credentials: string | undefined,
    method: string,
    path: string,
    body?: unknown,
  ): Promise<unknown> {
    const { token, username } = parseCredentials(credentials)
    const authorization = username
      ? `Basic ${Buffer.from(`${username}:${token}`).toString('base64')}`
      : `Bearer ${token}`
    // `next` links from Bitbucket are absolute: they are used as they are.
    const absolute = path.startsWith('https://')
    const res = await createHttpClient({
      baseUrl: absolute ? '' : (this.#options.apiUrl ?? DEFAULT_API),
      ...(this.#options.fetch ? { fetch: this.#options.fetch } : {}),
      headers: { accept: 'application/json', authorization },
      // 401: the token is wrong, expired or revoked. Retrying cannot help.
      fail: ({ status, data, retryAfter }) =>
        new ProviderApiError(
          status,
          `Bitbucket ${method} ${path}: ${text(obj(obj(data).error).message) ?? `HTTP ${status}`}`,
          { revoked: status === 401, retryAfter },
        ),
    }).request(method, path, body === undefined ? {} : { body })
    return res.data
  }

  verifyWebhook(rawBody: Buffer | string, headers: GitProvider.WebhookHeaders): boolean {
    const secret = this.#options.webhookSecret
    return secret !== undefined && bitbucketWebhookVerifier(secret).verifyWebhook(rawBody, headers)
  }

  /** The repositories of the workspace the token can see (`workspace/repo`), up to 500. */
  async listRepositories(
    workspace: string,
    credentials?: string,
  ): Promise<GitProvider.Repository[]> {
    const repos: GitProvider.Repository[] = []
    let next: string | undefined = `/repositories/${encodeURIComponent(workspace)}?pagelen=100`
    for (let page = 0; next && page < 5; page++) {
      // eslint-disable-next-line no-await-in-loop -- pages are fetched in order
      const data = obj(await this.#call(credentials, 'GET', next))
      const values: unknown = data.values
      if (Array.isArray(values)) {
        for (const r of values) {
          const ref = text(obj(r).full_name)
          if (ref) repos.push({ ref, private: obj(r).is_private === true })
        }
      }
      next = text(data.next)
    }
    return repos
  }

  /**
   * Sets the build's status on its commit. Bitbucket keeps one status per key and commit and
   * overwrites it on every post, so the key (derived from the name) is the id.
   */
  async upsertCheckRun(
    _workspace: string,
    repo: string,
    input: GitProvider.StatusInput,
    credentials?: string,
  ): Promise<string> {
    const { report } = input
    const key = bitbucketStatusKey(report.name)
    await this.#call(
      credentials,
      'POST',
      `/repositories/${repoPath(repo)}/commit/${encodeURIComponent(input.sha)}/statuses/build`,
      {
        key,
        state: stateOf(report),
        name: report.name.slice(0, 255),
        description: report.title.slice(0, 255),
        url: input.detailsUrl,
      },
    )
    return key
  }

  /** Edits `existingId`, else finds the token's own comment carrying the marker, else creates it. */
  upsertComment(
    _workspace: string,
    repo: string,
    prNumber: number,
    body: string,
    existingId?: string,
    credentials?: string,
  ): Promise<string> {
    return this.#writeMarked(repo, prNumber, PR_COMMENT_MARKER, body, existingId, credentials)
  }

  async #writeMarked(
    repo: string,
    prNumber: number,
    marker: string,
    body: string,
    existingId: string | undefined,
    credentials: string | undefined,
  ): Promise<string> {
    const base = `/repositories/${repoPath(repo)}/pullrequests/${prNumber}/comments`
    const id = existingId ?? (await this.#findOwn(base, marker, credentials))
    if (id) {
      try {
        await this.#call(credentials, 'PUT', `${base}/${encodeURIComponent(id)}`, {
          content: { raw: body },
        })
        return id
      } catch (err) {
        if (
          !(err instanceof ProviderApiError) ||
          err.revoked ||
          (err.status !== 404 && err.status !== 403)
        ) {
          throw err
        }
        // Deleted, or not ours to edit: write a new one.
      }
    }
    return this.#createComment(repo, prNumber, body, credentials)
  }

  /**
   * The comment carrying `marker` that the token's own account wrote. A token that can't say who
   * it is (some repository access tokens can't read `/user`) adopts nothing: it writes a new one.
   */
  async #findOwn(
    base: string,
    marker: string,
    credentials: string | undefined,
  ): Promise<string | undefined> {
    let me: string | undefined
    try {
      me = text(obj(await this.#call(credentials, 'GET', '/user')).uuid)
    } catch (err) {
      if (err instanceof ProviderApiError && err.revoked) throw err
    }
    if (!me) return undefined
    let next: string | undefined = `${base}?pagelen=100`
    for (let page = 0; next && page < 30; page++) {
      // eslint-disable-next-line no-await-in-loop -- pages are fetched in order
      const data = obj(await this.#call(credentials, 'GET', next))
      const values: unknown = data.values
      const found = Array.isArray(values)
        ? values.find(
            (c) =>
              obj(c).deleted !== true &&
              text(obj(obj(c).user).uuid) === me &&
              (text(obj(obj(c).content).raw) ?? '').includes(marker),
          )
        : undefined
      if (found) return text(obj(found).id)
      next = text(data.next)
    }
    return undefined
  }

  async #createComment(
    repo: string,
    prNumber: number,
    body: string,
    credentials: string | undefined,
  ): Promise<string> {
    const data = await this.#call(
      credentials,
      'POST',
      `/repositories/${repoPath(repo)}/pullrequests/${prNumber}/comments`,
      { content: { raw: body } },
    )
    const id = text(obj(data).id)
    if (!id) throw new ProviderApiError(502, 'Bitbucket returned no comment id')
    return id
  }

  /** A comment on a pull request as Bitbucket has it. */
  readComment(
    repo: string,
    prNumber: number,
    commentId: string,
    credentials?: string,
  ): Promise<unknown> {
    return this.#call(
      credentials,
      'GET',
      `/repositories/${repoPath(repo)}/pullrequests/${prNumber}/comments/${encodeURIComponent(commentId)}`,
    )
  }

  /** A pull request as Bitbucket has it. */
  readPullRequest(repo: string, prNumber: number, credentials?: string): Promise<unknown> {
    return this.#call(
      credentials,
      'GET',
      `/repositories/${repoPath(repo)}/pullrequests/${prNumber}`,
    )
  }

  /**
   * A reply on a pull request. All replies share one help comment per pull request, edited in
   * place (created the first time), so a refused command never piles up comments.
   */
  async reply(
    _workspace: string,
    repo: string,
    prNumber: number,
    body: string,
    credentials?: string,
  ): Promise<void> {
    await this.#writeMarked(
      repo,
      prNumber,
      HELP_COMMENT_MARKER,
      `${HELP_COMMENT_MARKER}\n${body}`,
      undefined,
      credentials,
    )
  }
}
