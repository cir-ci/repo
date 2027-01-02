import { existsSync } from 'node:fs'
import { join } from 'node:path'

import fastifyStatic from '@fastify/static'
import type { FastifyPluginAsync } from 'fastify'

import type { Deps } from '#http/lib/deps.ts'
import { isApiPath, noticePage, PAGE_CSP } from '#http/lib/pages.ts'

/**
 * The built web app (apps/web/dist): static files (the manifest and `sw.js` at the root, for the
 * installable app), and the app shell for every client-side route. Unknown `/api` and `/v1` paths get JSON 404s instead of the shell.
 */
export const webAppRoutes: FastifyPluginAsync<Deps.Dashboard> = async (app, deps) => {
  const dist = deps.webDist
  if (!dist || !existsSync(join(dist, 'index.html'))) {
    app.get('/*', async (req, reply) => {
      if (isApiPath(req.url)) return reply.code(404).send({ error: 'Not found' })
      return reply
        .type('text/html; charset=utf-8')
        .header('content-security-policy', PAGE_CSP)
        .send(
          noticePage(
            'Web app not built',
            'Run <code>pnpm build</code> to build <code>apps/web</code>. The API under <code>/api</code> works without it.',
          ),
        )
    })
    return
  }

  await app.register(fastifyStatic, {
    root: dist,
    wildcard: false,
    index: false,
    setHeaders(res, path) {
      // Vite puts content-hashed files under /assets; everything else must revalidate.
      res.header(
        'cache-control',
        path.includes(join(dist, 'assets')) ? 'public, max-age=31536000, immutable' : 'no-cache',
      )
      // The service worker script: never kept by an HTTP cache, or a new version would wait for
      // the cache to expire. It is served from the root, so its scope is the whole app.
      if (path === join(dist, 'sw.js')) res.header('cache-control', 'no-store')
      // Browsers read the manifest as its own type; the file's extension alone is not enough everywhere.
      if (path === join(dist, 'manifest.webmanifest')) {
        res.header('content-type', 'application/manifest+json; charset=utf-8')
      }
    },
  })
  app.get('/*', async (req, reply) => {
    if (isApiPath(req.url)) return reply.code(404).send({ error: 'Not found' })
    // A built file this version doesn't have (another instance's page asked, mid-update). Never the
    // page: browsers, caches and proxies would take it for the script.
    if (req.url.startsWith('/assets/'))
      return reply.code(404).header('cache-control', 'no-store').send({ error: 'Not found' })
    return reply.header('cache-control', 'no-cache').sendFile('index.html')
  })
}
