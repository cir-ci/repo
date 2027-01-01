import { EmptyState, TriageIcon, useDesign } from '@circi/ui'
import { Navigate, useParams } from '@tanstack/react-router'

import { NotFound } from '#app/NotFound.tsx'
import { useDocumentTitle } from '#lib/document-title.ts'
import { PageHeading } from '#lib/PageHeading.tsx'
import { QueryBoundary } from '#lib/QueryBoundary.tsx'

import { triageItemLink } from './api.ts'
import { useWaiting } from './use-waiting.ts'

/**
 * The workspace's triage, which the next design's rail opens: the first item that waits, in its
 * project's queue (the drawer lists them all), or that nothing does.
 */
export function WorkspaceTriagePage() {
  // The address is the next design's: today's app has no page here.
  return useDesign() === 'next' ? <First /> : <NotFound />
}

function First() {
  const { workspace } = useParams({ strict: false })
  useDocumentTitle('Triage', workspace)
  const query = useWaiting(workspace ?? '')
  const first = query.data?.items[0]
  if (first) return <Navigate {...triageItemLink(workspace ?? '', first)} replace />
  // A page of items can come back empty (each solved a moment ago) while others wait.
  const waiting = query.data?.counts.projects.find((p) => p.open > 0)
  if (waiting)
    return (
      <Navigate
        to="/$workspace/$project/triage"
        params={{ workspace: workspace ?? '', project: waiting.slug }}
        replace
      />
    )
  return (
    <>
      <PageHeading title="Triage" />
      <QueryBoundary
        query={query}
        announce="Loading triage"
        notFound="Workspace not found"
        rows={6}
      >
        {() => (
          <EmptyState icon={<TriageIcon />} title="Triage is clear">
            Flaky screenshots, missing baselines and failed builds land here.
          </EmptyState>
        )}
      </QueryBoundary>
    </>
  )
}
