import type { Build } from '@circi/api'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { useMemo } from 'react'

import { flakyQuery, isActive } from '#features/builds/api/index.ts'
import { useTrackedSelection } from '#lib/use-tracked-selection.ts'

import { defaultShot, groupShots, orderShots, type ShotGroup } from './review-model.ts'
import { ROUTE } from './search.ts'

/** A build's screenshots in review order, and the one on screen (`?shot=`), for both designs' review. */
export function useBuildShots(
  data: Build.Detail,
  /** The page scrolls a screenshot itself; otherwise the router puts back where the last one was. */
  ownScroll = false,
): useBuildShots.Result {
  const { build, project } = data
  const { shot: chosen } = useSearch({ from: ROUTE })
  const navigate = useNavigate({ from: ROUTE })
  // Flaky screenshots are set aside, but the page works without knowing them.
  const { data: flakyReport } = useQuery({
    ...flakyQuery(project.workspaceSlug, project.slug),
    enabled: !isActive(build.status),
  })
  const flaky = useMemo(() => new Set(flakyReport?.flaky.map((f) => f.name) ?? []), [flakyReport])
  const groups = useMemo(() => groupShots(data.diffs, flaky), [data.diffs, flaky])
  const ordered = useMemo(() => orderShots(groups), [groups])
  // By name: a re-run gives every comparison a new ID.
  const tracked = useTrackedSelection({
    items: ordered,
    getId: (d) => d.name,
    rowId: (d) => d.id,
    chosen,
    onChoose: (shot) =>
      void navigate({
        search: (prev) => ({ ...prev, shot }),
        replace: true,
        ...(ownScroll ? { resetScroll: false } : {}),
      }),
    scope: 'build',
    first: defaultShot(groups),
    refusal: {
      lost: 'That screenshot is no longer in this build. Choose another to go on.',
      missing: "The screenshot you opened isn't in this build. Choose another to go on.",
    },
  })
  return { ...tracked, groups, ordered }
}

export namespace useBuildShots {
  export interface Result extends useTrackedSelection.Result<Build.DiffItem> {
    groups: ShotGroup[]
    ordered: Build.DiffItem[]
  }
}
