import type { Triage } from '@circi/api'
import { TRIAGE_KINDS } from '@circi/core'
import { listWorkspaceTriage } from '@circi/db/queries'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'

import { currentUser } from '#http/hooks/session.ts'
import type { Deps } from '#http/lib/deps.ts'
import { presentTriageItem } from '#http/lib/triage.ts'
import { parse, queryText } from '#http/lib/validation.ts'

const params = z.object({ workspace: z.string() })

/** A page's last item, as text the client hands back unread: base64url of its JSON. */
const cursorItem = z.object({
  projectId: z.uuid(),
  kind: z.enum(TRIAGE_KINDS),
  key: queryText.min(1).max(600),
})
const cursor = z
  .string()
  .max(4000)
  .transform((text, ctx) => {
    try {
      const item = cursorItem.safeParse(JSON.parse(Buffer.from(text, 'base64url').toString()))
      if (item.success) return item.data
    } catch {
      // Not JSON: refused below.
    }
    ctx.addIssue({ code: 'custom', message: 'must be the `next` of an earlier page' })
    return z.NEVER
  })

const query = z.object({
  kind: z.enum(TRIAGE_KINDS).optional(),
  project: queryText.optional(),
  snoozed: z.stringbool().default(false),
  cursor: cursor.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})

/**
 * The triage queues of every project of a workspace the person may see, in one paged list with its
 * counts. What people do about an item goes through its project's own triage routes. Members only;
 * everyone else gets "not found", as does a project they may not see.
 */
export const dashboardWorkspaceTriageRoutes: FastifyPluginAsync<Deps.Dashboard> = async (
  app,
  deps,
) => {
  app.get(
    '/workspaces/:workspace/triage',
    async (req, reply): Promise<Triage.WorkspaceList | void> => {
      const p = parse(params, req.params)
      const q = parse(query, req.query)
      const user = currentUser(req)
      const found = await listWorkspaceTriage(deps.db, {
        userId: user.id,
        workspaceSlug: p.workspace,
        method: user.method,
        now: new Date(),
        limit: q.limit,
        kind: q.kind,
        projectSlug: q.project,
        snoozed: q.snoozed,
        after: q.cursor,
      })
      if (!found) return reply.code(404).send({ error: 'Workspace or project not found' })
      return {
        items: found.items.map(presentTriageItem),
        next: found.next && Buffer.from(JSON.stringify(found.next)).toString('base64url'),
        counts: found.counts,
      }
    },
  )
}
