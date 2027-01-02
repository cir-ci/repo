import { ChartNoAxesColumnIcon, EmptyState, SegmentedControl, Select, useDesign } from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { lazy, Suspense, useEffect } from 'react'

import { useCrumbNames } from '#features/projects/crumb-names.ts'
import { useSidebarModel } from '#features/sidebar/api.ts'
import { useDocumentTitle } from '#lib/document-title.ts'
import { crumbsFor, PageHeading } from '#lib/PageHeading.tsx'
import { QueryBoundary } from '#lib/QueryBoundary.tsx'

import {
  insightsQuery,
  isEmpty,
  type InsightsReport,
  type InsightsSearch,
  RANGE_OPTIONS,
  parseRange,
} from './api.ts'
import {
  BacklogCard,
  DecisionCard,
  FailedCard,
  FlakyCard,
  OutcomesCard,
  ProcessingCard,
  ReviewCard,
} from './Charts.tsx'
import {
  FailureReasonsCard,
  FlakiestCard,
  IgnoreRegionsCard,
  MostChangedCard,
  MostRejectedCard,
  OldestWaitingCard,
  RejectionReasonsCard,
  ReviewerLoadCard,
  StorageCard,
  ProjectsCard,
} from './Lists.tsx'
import { showReport } from './report-view.ts'
import { ROUTE } from './routes.ts'
import { InsightsSort } from './sort.tsx'
import { Tiles } from './Tiles.tsx'

import styles from './Insights.module.css'

const ALL = '__all__'

/** `?report=`: its card scrolls into view once there is one, and again when another is asked for. */
function useReportInView(report: InsightsReport | undefined, ready: boolean) {
  useEffect(() => {
    if (ready && report !== undefined) showReport(report)
  }, [report, ready])
}

const NextInsightsPage = lazy(() => import('./NextInsightsPage.tsx'))

export function InsightsPage() {
  // The next design's drawer has the reports and the filters, so its page is one report.
  return useDesign() === 'next' ? (
    <Suspense fallback={null}>
      <NextInsightsPage />
    </Suspense>
  ) : (
    <TodayInsights />
  )
}

function TodayInsights() {
  const { workspace } = useParams({ from: ROUTE })
  const search = useSearch({ from: ROUTE })
  const navigate = useNavigate()
  useDocumentTitle('Insights', workspace)
  const query = useQuery(insightsQuery(workspace, search))
  const { data: sidebar } = useSidebarModel(workspace)
  const names = useCrumbNames(workspace)

  const go = (next: InsightsSearch) =>
    void navigate({ to: ROUTE, params: { workspace }, search: next })
  const projects = sidebar?.projects ?? []
  const projectItems = [
    { value: ALL, label: 'All projects' },
    ...projects.map((p) => ({ value: p.slug, label: p.name })),
  ]
  // The server answers 404 for a project it doesn't know ("/acme/nope/insights"): say which is missing.
  const unknownProject = Boolean(
    search.project && sidebar && !projects.some((p) => p.slug === search.project),
  )
  if (search.project && !projects.some((p) => p.slug === search.project)) {
    projectItems.push({ value: search.project, label: search.project })
  }

  useReportInView(search.report, query.isSuccess)

  return (
    <>
      <PageHeading
        crumbs={crumbsFor(names)}
        title="Insights"
        actions={
          <div className={styles.filters}>
            <Select
              label="Project"
              hideLabel
              items={projectItems}
              value={search.project ?? ALL}
              onValueChange={(v) =>
                go({
                  range: search.range,
                  ...(v === ALL ? {} : { project: v }),
                  ...(search.report ? { report: search.report } : {}),
                  ...(search.sort ? { sort: search.sort } : {}),
                })
              }
            />
            <SegmentedControl
              label="Time range"
              options={RANGE_OPTIONS}
              value={String(search.range)}
              onChange={(v) => go({ ...search, range: parseRange(v) })}
            />
          </div>
        }
      />
      <div className={styles.body}>
        <QueryBoundary
          query={query}
          announce="Loading insights"
          notFound={unknownProject ? 'Project not found' : 'Workspace not found'}
          rows={4}
        >
          {(data) =>
            isEmpty(data) ? (
              <EmptyState icon={<ChartNoAxesColumnIcon />} title="No data yet">
                Nothing was built or reviewed in the last {search.range} days. Try a longer range.
              </EmptyState>
            ) : (
              <InsightsSort
                text={search.sort}
                onChange={(sort) =>
                  void navigate({
                    to: ROUTE,
                    params: { workspace },
                    search: { ...search, sort },
                    replace: true,
                  })
                }
              >
                <Tiles data={data} days={search.range} />
                <h2 className={styles.section}>Trends</h2>
                <div className={styles.grid}>
                  <ReviewCard data={data} />
                  <DecisionCard data={data} />
                  <OutcomesCard data={data} />
                  <BacklogCard data={data} />
                </div>
                <div className={styles.grid3}>
                  <FlakyCard data={data} />
                  <FailedCard data={data} days={search.range} />
                  <ProcessingCard data={data} />
                </div>
                <h2 className={styles.section}>Breakdowns</h2>
                <div className={styles.grid1}>
                  <ProjectsCard data={data} days={search.range} />
                </div>
                <div className={styles.grid}>
                  <FailureReasonsCard data={data} />
                  <RejectionReasonsCard data={data} />
                  <IgnoreRegionsCard data={data} days={search.range} />
                  <StorageCard data={data} />
                </div>
                <div className={styles.grid1}>
                  <ReviewerLoadCard data={data} days={search.range} />
                </div>
                <h2 className={styles.section}>Lists</h2>
                <div className={styles.grid}>
                  <MostChangedCard data={data} days={search.range} />
                  <FlakiestCard data={data} />
                  <OldestWaitingCard data={data} />
                  <MostRejectedCard data={data} days={search.range} />
                </div>
              </InsightsSort>
            )
          }
        </QueryBoundary>
      </div>
    </>
  )
}
