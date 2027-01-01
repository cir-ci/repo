import { once } from 'node:events'
import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'

import { allowPrivateHosts } from '@circi/core/node'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import {
  AnswerTooLargeError,
  outboundFetch,
  PrivateAddressError,
  privateHostOf,
} from '#src/outbound-fetch.ts'

const seen: string[] = []
const server = createServer((req, res) => {
  let body = ''
  req.on('data', (chunk: Buffer) => (body += chunk.toString()))
  req.on('end', () => {
    seen.push(`${req.method} ${req.url} ${String(req.headers['private-token'] ?? '-')} ${body}`)
    if (req.url === '/moved') res.writeHead(302, { location: '/elsewhere' }).end()
    else if (req.url === '/endless') {
      res.writeHead(200)
      const more = () => {
        while (res.writable && res.write(Buffer.alloc(16 * 1024)));
      }
      res.on('drain', more)
      more()
    } else if (req.url === '/zipped') {
      res.writeHead(200, { 'content-encoding': 'gzip' }).end(gzipSync('a'.repeat(100_000)))
    } else if (req.url === '/open') res.writeHead(200).write('some')
    else if (req.url === '/odd') res.writeHead(600).end()
    else if (req.url === '/empty') res.writeHead(204).end()
    else res.writeHead(201, { 'content-type': 'application/json' }).end('{"ok":true}')
  })
})
let port = 0

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  port = typeof address === 'object' && address ? address.port : 0
})
afterAll(() => {
  server.close()
})

type Resolve = NonNullable<outboundFetch.Options['resolve']>
/** A name server that says every name is at these addresses. */
const at =
  (...addresses: string[]): Resolve =>
  (_host, done) =>
    done(
      null,
      addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    )

/** A name server that never answers. */
const never: Resolve = () => {}

describe('calls to an address a person typed in', () => {
  it('says why when every address of a name refuses the connection', async () => {
    const closed = createServer()
    closed.listen(0, '127.0.0.1')
    await once(closed, 'listening')
    const address = closed.address()
    const gone = typeof address === 'object' && address ? address.port : 0
    closed.close()
    await once(closed, 'close')
    const call = outboundFetch({ allowPrivate: true, resolve: at('127.0.0.1', '::1') })
    await expect(call(`http://hooks.example.com:${gone}/`)).rejects.toMatchObject({
      message: expect.stringContaining('ECONNREFUSED'),
      code: 'ECONNREFUSED',
    })
  })

  it('refuses a name with a private address, without connecting', async () => {
    const before = seen.length
    const url = `http://gitlab.example.com:${port}/api`
    const refused = [at('127.0.0.1'), at('203.0.113.7', '127.0.0.1'), at('::1')].map((resolve) =>
      outboundFetch({ resolve })(url),
    )
    for (const result of await Promise.allSettled(refused)) {
      expect(result).toMatchObject({ status: 'rejected', reason: { host: 'gitlab.example.com' } })
    }
    await expect(outboundFetch()(`http://127.0.0.1:${port}/api`)).rejects.toBeInstanceOf(
      PrivateAddressError,
    )
    expect(seen).toHaveLength(before)
  })

  it('connects to the address that was checked, with the method, headers and body', async () => {
    const call = outboundFetch({ resolve: at('127.0.0.1'), allowPrivate: true })
    const res = await call(`http://gitlab.example.com:${port}/api/v4/x?y=1`, {
      method: 'POST',
      headers: { 'private-token': 'tok' },
      body: '{"a":"é"}',
    })
    expect([res.status, res.headers.get('content-type'), await res.json()]).toEqual([
      201,
      'application/json',
      { ok: true },
    ])
    expect(seen.at(-1)).toBe('POST /api/v4/x?y=1 tok {"a":"é"}')
    expect((await call(`http://gitlab.example.com:${port}/empty`)).status).toBe(204)
  })

  it('does not follow a redirect', async () => {
    const call = outboundFetch({ resolve: at('127.0.0.1'), allowPrivate: true })
    const res = await call(`http://gitlab.example.com:${port}/moved`)
    expect(res.status).toBe(302)
    expect(seen.at(-1)).toMatch(/^GET \/moved/)
  })

  it('gives up when asked to', async () => {
    await expect(
      outboundFetch({ resolve: never })('https://gitlab.example.com/', {
        signal: AbortSignal.timeout(20),
      }),
    ).rejects.toThrow(/abort|timeout/i)
  })

  it('reports an answer with a status outside of HTTP as a failed call', async () => {
    const call = outboundFetch({ allowPrivate: true })
    await expect(call(`http://127.0.0.1:${port}/odd`)).rejects.toThrow(/status/i)
  })
})

const url = (path: string) => `http://127.0.0.1:${port}${path}`

describe('the answer', () => {
  it('has a size limit, as it is read and as it is decompressed', async () => {
    await expect(outboundFetch({ allowPrivate: true })(url('/endless'))).rejects.toBeInstanceOf(
      AnswerTooLargeError,
    )
    const small = outboundFetch({ allowPrivate: true, maxBytes: 50_000 })
    await expect(small(url('/zipped'))).rejects.toBeInstanceOf(AnswerTooLargeError)
    const res = await outboundFetch({ allowPrivate: true, maxBytes: 100_000 })(url('/zipped'))
    expect(await res.text()).toBe('a'.repeat(100_000))
    expect(res.headers.has('content-encoding')).toBe(false)
  })

  it('has a time limit up to its last byte', async () => {
    await expect(
      outboundFetch({ allowPrivate: true, timeoutMs: 100 })(url('/open')),
    ).rejects.toThrow(/timeout/i)
  })

  it('is only its status when nobody needs the body', async () => {
    const call = outboundFetch({ allowPrivate: true, statusOnly: true, timeoutMs: 5000 })
    const statuses = await Promise.all(
      ['/endless', '/open'].map(async (path) => {
        const res = await call(url(path))
        return [res.status, await res.text()]
      }),
    )
    expect(statuses).toEqual([
      [200, ''],
      [200, ''],
    ])
  })
})

describe('hosts the operator names', () => {
  afterEach(() => allowPrivateHosts([]))

  it('may be on a private network, others may not', async () => {
    const lan = { resolve: at('10.1.2.3') }
    expect(await privateHostOf('https://gitlab.corp.example/', lan)).toBe('gitlab.corp.example')
    allowPrivateHosts(['GitLab.corp.example', '10.0.0.5'])
    expect(await privateHostOf('https://gitlab.corp.example/', lan)).toBeUndefined()
    expect(await privateHostOf('https://jira.corp.example/', lan)).toBe('jira.corp.example')
    expect(await privateHostOf('https://10.0.0.5/')).toBeUndefined()
    expect(await privateHostOf('https://10.0.0.6/')).toBe('10.0.0.6')
    allowPrivateHosts(['FD12:0:0:0:0:0:0:7'])
    expect(await privateHostOf('https://[fd12::7]/')).toBeUndefined()
    expect(await privateHostOf('https://[fd12::8]/')).toBe('[fd12::8]')
  })

  it('need their loopback or link-local address named too', async () => {
    allowPrivateHosts(['gitlab.corp.example'])
    const refused = ['127.0.0.1', '169.254.169.254', '::1', 'fe80::1', 'fd00:ec2::254'].map((a) =>
      privateHostOf('https://gitlab.corp.example/', { resolve: at(a) }),
    )
    expect(new Set(await Promise.all(refused))).toEqual(new Set(['gitlab.corp.example']))
    allowPrivateHosts(['gitlab.corp.example', '127.0.0.1'])
    const call = outboundFetch({ resolve: at('127.0.0.1') })
    expect((await call(`http://gitlab.corp.example:${port}/empty`)).status).toBe(204)
  })
})
