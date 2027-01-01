import { lookup as systemLookup, type LookupAddress } from 'node:dns'
import { type IncomingMessage, request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP, type LookupFunction } from 'node:net'
import type { Readable } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'

import { ALLOWED_HOSTS_SETTING, mayConnect, webhookUrlProblem } from '@circi/core/node'

/**
 * `fetch` for addresses a person typed in (a GitLab server, a Jira site, an identity provider, a
 * webhook receiver, a push service). The name is resolved for each connection, the server must be
 * allowed to connect to every address it has (`mayConnect`), and the connection goes to exactly
 * those addresses. Redirects are answered as they are, not followed. With `allowPrivate`
 * (`WEBHOOK_ALLOW_PRIVATE_ADDRESSES`) any address is fine.
 *
 * An answer has a size limit, counted as it is read and as it is decompressed, and a time limit
 * from the call to its last byte. A caller that needs other limits passes them.
 */

/** The host is on a private network and the operator hasn't allowed it. */
export class PrivateAddressError extends Error {
  readonly host: string
  constructor(host: string) {
    super(
      `${host} is on a private network. The server's operator can allow it by adding ${host} to ${ALLOWED_HOSTS_SETTING}`,
    )
    this.name = 'PrivateAddressError'
    this.host = host
  }
}

/** The answer is larger than the caller takes. */
export class AnswerTooLargeError extends Error {
  constructor(host: string, maxBytes: number) {
    super(`${host} answered with more than ${maxBytes} bytes`)
    this.name = 'AnswerTooLargeError'
  }
}

const MAX_ANSWER_BYTES = 10 * 1024 * 1024
const ANSWER_TIMEOUT_MS = 30_000

type Resolve = (host: string, done: (err: Error | null, addresses: LookupAddress[]) => void) => void

export namespace outboundFetch {
  export interface Options {
    allowPrivate?: boolean | undefined
    /** Resolves a name to all its addresses; replaceable in tests. */
    resolve?: Resolve | undefined
    /** The largest answer, read or decompressed. Default 10 MB. */
    maxBytes?: number | undefined
    /** How long the whole answer may take. Default 30 seconds. */
    timeoutMs?: number | undefined
    /** Only the status and headers matter: the body isn't read. */
    statusOnly?: boolean | undefined
  }
}

const resolveAll: Resolve = (host, done) => systemLookup(host, { all: true }, done)

/** The `lookup` of a connection: only hands out addresses that may be connected to. */
function checkedLookup(options: outboundFetch.Options): LookupFunction {
  return (host, wanted, done) => {
    ;(options.resolve ?? resolveAll)(host, (err, addresses) => {
      const [first] = addresses ?? []
      if (err || !first) {
        done(err ?? new Error(`${host} has no address`), '', 4)
      } else if (!options.allowPrivate && addresses.some((a) => !mayConnect(host, a.address))) {
        done(new PrivateAddressError(host), '', 4)
      } else if (wanted.all) done(null, addresses)
      else done(null, first.address, first.family)
    })
  }
}

/**
 * The host of an address that `outboundFetch` would refuse, without connecting; undefined when
 * it would connect. Rejects when the name can't be resolved now.
 */
export function privateHostOf(
  address: string,
  options: outboundFetch.Options = {},
): Promise<string | undefined> {
  const { hostname } = new URL(address)
  if (webhookUrlProblem(address, { allowPrivate: options.allowPrivate === true })) {
    return Promise.resolve(hostname)
  }
  // An address written as numbers was judged by its text.
  if (isIP(hostname.replace(/^\[|\]$/g, ''))) return Promise.resolve(undefined)
  return new Promise((resolve, reject) => {
    checkedLookup(options)(hostname, { all: true }, (err) => {
      if (err instanceof PrivateAddressError) resolve(hostname)
      else if (err) reject(err)
      else resolve(undefined)
    })
  })
}

const NO_BODY = new Set([204, 205, 304])

const decoders = {
  gzip: createGunzip,
  'x-gzip': createGunzip,
  deflate: createInflate,
  br: createBrotliDecompress,
}

/** The answer's body, decompressed; both sizes are counted as it is read. */
async function readBody(res: IncomingMessage, host: string, maxBytes: number): Promise<Buffer> {
  const encoding = res.headers['content-encoding']?.trim().toLowerCase() ?? 'identity'
  let read = 0
  const chunks: Buffer[] = []
  let body: Readable = res
  if (encoding !== 'identity') {
    const create = Object.entries(decoders).find(([name]) => name === encoding)?.[1]
    if (!create) throw new Error(`${host} answered with an unknown content encoding`)
    const decoder = create()
    let received = 0
    res.on('data', (chunk: Buffer) => {
      received += chunk.length
      if (received > maxBytes) decoder.destroy(new AnswerTooLargeError(host, maxBytes))
    })
    res.on('error', (err) => decoder.destroy(err))
    body = res.pipe(decoder)
  }
  for await (const chunk of body) {
    if (!Buffer.isBuffer(chunk)) continue
    read += chunk.length
    if (read > maxBytes) throw new AnswerTooLargeError(host, maxBytes)
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/** The answer as `fetch` gives it: decompressed, so without the headers about its compressed form. */
function responseOf(res: IncomingMessage, body: Buffer | null): Response {
  const status = res.statusCode ?? 502
  const headers = new Headers()
  for (const [name, values] of Object.entries(res.headersDistinct)) {
    for (const value of values ?? []) headers.append(name, value)
  }
  if (headers.has('content-encoding')) {
    headers.delete('content-encoding')
    headers.delete('content-length')
  }
  return new Response(!body || NO_BODY.has(status) ? null : new Uint8Array(body), {
    status,
    statusText: res.statusMessage ?? '',
    headers,
  })
}

/** A name with several addresses fails with an error that has no message, only one per address. */
function withReason(err: Error): Error {
  if (!(err instanceof AggregateError) || err.message) return err
  const reasons = err.errors.map((e: unknown) => (e instanceof Error ? e.message : String(e)))
  const code = 'code' in err ? { code: err.code } : {}
  return Object.assign(new Error(reasons.join('; '), { cause: err }), code)
}

export function outboundFetch(options: outboundFetch.Options = {}): typeof fetch {
  const lookup = checkedLookup(options)
  const { maxBytes = MAX_ANSWER_BYTES, timeoutMs = ANSWER_TIMEOUT_MS } = options
  return async (input, init) => {
    const asked = new Request(input, init)
    const url = new URL(asked.url)
    // An address written as numbers is never looked up, so the text is checked as well.
    if (webhookUrlProblem(url.href, { allowPrivate: options.allowPrivate === true })) {
      throw new PrivateAddressError(url.hostname)
    }
    const body = asked.body ? Buffer.from(await asked.arrayBuffer()) : undefined
    const headers = Object.fromEntries(asked.headers)
    if (body) headers['content-length'] = String(body.length)
    if (!headers['accept-encoding']) headers['accept-encoding'] = 'gzip, deflate, br'
    const signal = AbortSignal.any([asked.signal, AbortSignal.timeout(timeoutMs)])
    return new Promise<Response>((resolve, reject) => {
      const send = url.protocol === 'https:' ? httpsRequest : httpRequest
      const answer = async (res: IncomingMessage) => {
        try {
          const whole = options.statusOnly ? null : await readBody(res, url.hostname, maxBytes)
          resolve(responseOf(res, whole))
        } catch (err) {
          // Too large, cut short, or a status or header outside of what HTTP allows.
          reject(signal.aborted ? signal.reason : err)
        } finally {
          res.destroy()
        }
      }
      const req = send(url, { method: asked.method, headers, lookup, signal }, (res) => {
        void answer(res)
      })
      req.on('error', (err) => reject(signal.aborted ? signal.reason : withReason(err)))
      req.end(body)
    })
  }
}
