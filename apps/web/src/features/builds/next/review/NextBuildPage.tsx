import { Skeleton } from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'

import { buildQuery } from '#features/builds/api/index.ts'
import { buildHeading } from '#features/builds/build-title.ts'
import { ROUTE } from '#features/builds/search.ts'
import { useProcessingAnnouncement } from '#features/builds/use-processing-announcement.ts'
import { useCrumbNames } from '#features/projects/crumb-names.ts'
import { useDocumentTitle } from '#lib/document-title.ts'
import { ErrorState } from '#lib/ErrorState.tsx'
import { crumbsFor, PageHeading } from '#lib/PageHeading.tsx'

import { NextBuildReview } from './NextBuildReview.tsx'

import styles from './NextBuildReview.module.css'

/** The review of a build in the next design. */
export function NextBuildPage() {
  const params = useParams({ from: ROUTE })
  const number = Number(params.number)
  const { data, error, refetch } = useQuery(buildQuery(params.workspace, params.project, number))
  useDocumentTitle(`Build #${number}`, params.project)
  useProcessingAnnouncement(data)
  const names = useCrumbNames(params.workspace, params.project)
  // One per build: a form, a draft or an answer of one build never lands on another.
  if (data) {
    return (
      <NextBuildReview key={`${params.workspace}/${params.project}/${params.number}`} data={data} />
    )
  }
  return (
    <>
      <PageHeading crumbs={crumbsFor(names)} title={buildHeading(number, null)} />
      {error ? (
        <ErrorState
          error={error}
          onRetry={() => void refetch()}
          notFound="This build doesn't exist"
        />
      ) : (
        <div className={styles.loading} aria-busy="true">
          <Skeleton width={80} height={320} />
          <Skeleton width="100%" height={420} />
          <Skeleton width="100%" height={420} />
        </div>
      )}
    </>
  )
}
