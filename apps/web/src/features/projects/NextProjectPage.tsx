import { useNavigate, useParams, useSearch } from '@tanstack/react-router'

import {
  type BuildFilters,
  parseBuildsSearch,
  toSearch,
} from '#features/builds/list/builds-filters.ts'
import { GitAttentionBanner } from '#features/builds/list/GitAttentionBanner.tsx'
import { NextBuildsList } from '#features/builds/next/list/NextBuildsList.tsx'
import { useCrumbNames } from '#features/projects/crumb-names.ts'
import { useDocumentTitle } from '#lib/document-title.ts'
import { crumbsFor, PageHeading } from '#lib/PageHeading.tsx'

import { FlakyBanner } from './FlakyBanner.tsx'
import { ProjectTabs } from './ProjectTabs.tsx'

/** A project's builds in the next design: its page tabs, the list, and what needs a word above it. */
export function NextProjectPage() {
  const { workspace, project } = useParams({ from: '/$workspace/$project' })
  const { before, ...filters } = parseBuildsSearch(useSearch({ from: '/$workspace/$project' }))
  const navigate = useNavigate()
  const names = useCrumbNames(workspace, project)
  useDocumentTitle('Builds', names.project?.name ?? project)
  const setFilters = (next: BuildFilters) =>
    void navigate({
      to: '/$workspace/$project',
      params: { workspace, project },
      search: toSearch(next),
      replace: true,
    })
  return (
    <>
      <PageHeading crumbs={crumbsFor(names)} title="Builds" />
      <NextBuildsList
        workspace={workspace}
        project={project}
        filters={filters}
        onFiltersChange={setFilters}
        before={before}
        renderTabs={(total) => (
          <ProjectTabs workspace={workspace} project={project} current="builds" builds={total} />
        )}
        renderNotices={(around) => (
          <>
            <GitAttentionBanner attention={around?.gitAttention} />
            <FlakyBanner
              workspace={workspace}
              project={project}
              defaultBranch={around?.project.defaultBranch}
            />
          </>
        )}
      />
    </>
  )
}
