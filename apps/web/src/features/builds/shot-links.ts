import type { Build } from '@circi/api'
import { useNavigate, useParams, useRouter, useSearch } from '@tanstack/react-router'
import { useCallback, useMemo } from 'react'

import { type BuildSearch, ROUTE } from './search.ts'

/** What the addresses of a build's screenshots share: the build, and the page's search but `shot`. */
export interface ShotLinks {
  params: { workspace: string; project: string; number: string }
  search: Omit<BuildSearch, 'shot'>
}

/**
 * The address and the opening of a build's screenshots, for a list of thousands: `links` and
 * `open` stay the same objects while someone walks the list, so memoized rows don't draw again.
 */
export function useShotLinks(): {
  links: ShotLinks
  open: (shot: Pick<Build.DiffItem, 'name'>) => void
} {
  const { workspace, project, number } = useParams({ from: ROUTE })
  const { mode, sidebar, comment } = useSearch({ from: ROUTE })
  const navigate = useNavigate({ from: ROUTE })
  const links = useMemo(
    () => ({
      params: { workspace, project, number },
      search: {
        ...(mode ? { mode } : {}),
        ...(sidebar ? { sidebar } : {}),
        ...(comment ? { comment } : {}),
      },
    }),
    [workspace, project, number, mode, sidebar, comment],
  )
  const open = useCallback(
    (shot: Pick<Build.DiffItem, 'name'>) =>
      void navigate({ search: (prev) => ({ ...prev, shot: shot.name }) }),
    [navigate],
  )
  return { links, open }
}

/** Makes the address of one screenshot. */
export function useShotHref(): (links: ShotLinks, name: string) => string {
  const router = useRouter()
  return ({ params, search }, name) =>
    router.buildLocation({ to: ROUTE, params, search: { ...search, shot: name } }).href
}
