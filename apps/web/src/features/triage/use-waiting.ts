import type { Triage } from '@circi/api'
import { useQuery } from '@tanstack/react-query'

import { workspaceTriageQuery } from './api.ts'

/**
 * What waits in the workspace's triage as the server says now. What is cached (kept between visits
 * too) may be old, and so may what stays after a failed refresh: neither decides where to go, nor
 * that triage is clear. `data` is there only once the server has answered since this was mounted.
 */
export function useWaiting(workspace: string): useWaiting.Result {
  const query = useQuery({ ...workspaceTriageQuery(workspace), refetchOnMount: 'always' })
  const known = query.isFetchedAfterMount && !query.isError
  return { data: known ? query.data : undefined, error: query.error, refetch: query.refetch }
}

export namespace useWaiting {
  export interface Result {
    data: Triage.WorkspaceList | undefined
    error: Error | null
    refetch: () => unknown
  }
}
