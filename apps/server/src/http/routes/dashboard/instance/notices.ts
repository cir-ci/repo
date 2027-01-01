import { getPublicUrlChange, publicUrlChecklist } from '@circi/db/queries'
import { dismissPublicUrlNotice } from '@circi/services'
import type { FastifyPluginAsync } from 'fastify'

import { currentUser } from '#http/hooks/session.ts'
import type { Deps } from '#http/lib/deps.ts'

/** Things only the people who run the instance need to hear about. */
export const dashboardInstanceRoutes: FastifyPluginAsync<Deps.Dashboard> = async (app, deps) => {
  app.get('/instance/notices', async (req) => {
    const change = currentUser(req).instanceAdmin ? await getPublicUrlChange(deps.db) : undefined
    return {
      publicUrlChange: change ? { ...change, checklist: publicUrlChecklist(change) } : null,
    }
  })

  app.post('/instance/notices/public-url/dismiss', async (req, reply) => {
    if (!currentUser(req).instanceAdmin) {
      return reply.code(403).send({ error: 'Only instance admins can do this' })
    }
    await dismissPublicUrlNotice(deps.db)
    return reply.code(204).send()
  })
}
