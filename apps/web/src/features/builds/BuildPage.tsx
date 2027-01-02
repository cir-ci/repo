import { Delayed, ListSkeleton, Skeleton, useDesign } from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import { lazy } from 'react'

import { buildQuery } from '#features/builds/api/index.ts'
import { useCrumbNames } from '#features/projects/crumb-names.ts'
import { useDocumentTitle } from '#lib/document-title.ts'
import { ErrorState } from '#lib/ErrorState.tsx'
import { crumbsFor, PageHeading, projectBuildsCrumb } from '#lib/PageHeading.tsx'

import { buildTitle } from './build-title.ts'
import { BuildReview } from './BuildReview.tsx'
import { ROUTE } from './search.ts'
import { useProcessingAnnouncement } from './use-processing-announcement.ts'

import styles from './BuildPage.module.css'

const NextBuildPage = lazy(() =>
  import('./next/review/NextBuildPage.tsx').then((m) => ({ default: m.NextBuildPage })),
)

/** The review of a build, in the design in force. */
export function BuildPage() {
  return useDesign() === 'next' ? <NextBuildPage /> : <TodayBuildPage />
}

function TodayBuildPage() {
  const params = useParams({ from: ROUTE })
  const number = Number(params.number)
  const { data, error, refetch } = useQuery(buildQuery(params.workspace, params.project, number))
  useDocumentTitle(`Build #${number}`, params.project)
  useProcessingAnnouncement(data)
  const names = useCrumbNames(params.workspace, params.project)

  // One per build: a dialog, a draft or an answer of one build never lands on another.
  if (data) {
    return (
      <BuildReview key={`${params.workspace}/${params.project}/${params.number}`} data={data} />
    )
  }

  // The breadcrumb is known from the URL, so only the rest waits; placeholders keep the layout still.
  return (
    <div className={styles.page}>
      <PageHeading
        crumbs={crumbsFor(names, [projectBuildsCrumb(params.workspace, params.project)])}
        title={buildTitle(number)}
      />
      {error ? (
        <ErrorState
          error={error}
          onRetry={() => void refetch()}
          notFound="This build doesn't exist"
        />
      ) : (
        <div className={styles.body}>
          <div className={styles.list}>
            <Delayed>
              <ListSkeleton rows={6} />
            </Delayed>
          </div>
          <div className={styles.placeholder}>
            <Delayed>
              <Skeleton height={420} />
            </Delayed>
          </div>
        </div>
      )}
    </div>
  )
}
