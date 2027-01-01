import { once } from 'node:events'
import { createServer } from 'node:http'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { gitlab } from '#src/kinds/gitlab/definition.ts'
import { jira } from '#src/kinds/jira/definition.ts'
import type { IntegrationDefinition } from '#src/sdk/definition.ts'

const seen: string[] = []
const server = createServer((req, res) => {
  let body = ''
  req.on('data', (chunk: Buffer) => (body += chunk.toString()))
  req.on('end', () => {
    seen.push(`${req.method} ${req.url} ${String(req.headers['private-token'] ?? '-')} ${body}`)
    if (req.url === '/moved') res.writeHead(302, { location: '/elsewhere' }).end()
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

const ctx = (config: IntegrationDefinition.InstanceConfig = {}) => ({
  authSecret: 'instance-secret',
  publicOrigin: 'https://ci.acme.io',
  config,
})
const credentials = () => JSON.stringify({ baseUrl: `http://127.0.0.1:${port}`, token: 'tok' })

const listed = (config?: IntegrationDefinition.InstanceConfig) =>
  gitlab.capabilities.git?.provider(ctx(config))?.listRepositories('x#1', credentials())

describe('GitLab and Jira', () => {
  it('are asked only at public addresses, unless the instance allows private ones', async () => {
    await expect(listed()).rejects.toMatchObject({ code: 'invalid_input' })
    const before = seen.length
    await listed({ allowPrivateAddresses: true })?.catch(() => {})
    expect(seen.length).toBeGreaterThan(before)
    const tracker = jira.capabilities.tracker?.create(
      JSON.stringify({
        kind: 'jira',
        siteUrl: `http://127.0.0.1:${port}`,
        email: 'a@acme.test',
        apiToken: 't',
      }),
      ctx(),
    )
    await expect(tracker?.listTargets()).rejects.toMatchObject({ code: 'invalid_input' })
  })
})
