import type { View } from '@circi/api'
import { useState } from 'react'

import { parseFilters } from '#features/builds/list/builds-filters.ts'
import { countText } from '#features/builds/list/use-build-actions.tsx'
import { NextBuildsList } from '#features/builds/next/list/NextBuildsList.tsx'
import { PageHeading } from '#lib/PageHeading.tsx'

import styles from './NextViewBuilds.module.css'

/** A saved view in the next design: its builds, with its filters to change for this visit. */
export function NextViewBuilds({ workspace, view, crumbs }: NextViewBuilds.Props) {
  const [filters, setFilters] = useState(() => parseFilters({ ...view.filters }))
  const where = view.project ? `in ${view.project.name}` : 'in every project'
  return (
    <>
      <PageHeading crumbs={crumbs} title={view.name} />
      <NextBuildsList
        workspace={workspace}
        project={view.project?.slug}
        filters={filters}
        onFiltersChange={setFilters}
        canSave={false}
        renderTabs={(total) => (
          <span className={styles.count} role="status">
            {total === undefined ? '' : `${countText(total)} ${where}`}
          </span>
        )}
      />
    </>
  )
}

export namespace NextViewBuilds {
  export interface Props {
    workspace: string
    view: View.Item
    crumbs: ReadonlyArray<PageHeading.Crumb>
  }
}
