import type { Sidebar, View } from '@circi/api'
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'

import { sameFilters } from '#features/builds/list/builds-filters.ts'
import { workspacePath } from '#lib/api-paths.ts'
import { getJson, post, send } from '#lib/http.ts'
import { invalidateAll, keys } from '#lib/query-keys.ts'

export const viewsQuery = (workspace: string) =>
  queryOptions({
    queryKey: keys.views(workspace),
    queryFn: () => getJson<View.List>(workspacePath(workspace, 'views')),
  })

/** How many builds each of the person's views lists; loaded only where the counts show. */
export const viewCountsQuery = (workspace: string) =>
  queryOptions({
    queryKey: keys.viewCounts(workspace),
    queryFn: () => getJson<View.Counts>(workspacePath(workspace, 'views', 'counts')),
  })

/** A view's count as shown: "12", "100+" when there are more, nothing for none (or not known yet). */
export function viewCountText(counts: View.Counts | undefined, id: string): string | undefined {
  const found = counts?.counts.find((c) => c.id === id)
  if (!found || found.count === 0) return undefined
  return found.more ? `${found.count}+` : String(found.count)
}

/** The view with `id` in a list of the person's views. */
export const findView = (views: readonly View.Item[] | undefined, id: string) =>
  views?.find((v) => v.id === id)

/** The saved view of this project (or, without one, of the whole workspace) whose filters are these. */
export const viewWithFilters = (
  views: readonly View.Item[] | undefined,
  project: string | undefined,
  filters: View.Filters,
) =>
  views?.find((v) => (v.project?.slug ?? undefined) === project && sameFilters(v.filters, filters))

/** Saves the filters of a project's builds list as a view; pinned, so it shows under "Your views" at once. */
export function useSaveView(workspace: string) {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { what: 'save the view' },
    mutationFn: (input: { name: string; project?: string | undefined; filters: View.Filters }) =>
      post<View.Item>(workspacePath(workspace, 'views'), { ...input, pinned: true }),
    onSuccess: () =>
      invalidateAll(
        queryClient,
        keys.sidebar(workspace),
        keys.views(workspace),
        keys.viewCounts(workspace),
      ),
  })
}

/** Pins or unpins a project in the sidebar. */
export function usePinProject(workspace: string, project: string) {
  const queryClient = useQueryClient()
  return useMutation({
    meta: { what: 'pin the project' },
    mutationFn: (pinned: boolean) =>
      send<Sidebar.PinResult>(
        pinned ? 'PUT' : 'DELETE',
        workspacePath(workspace, 'pinned-projects', project),
      ),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.sidebar(workspace) }),
  })
}
