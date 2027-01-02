import type { Insights } from '@circi/api'
import { Button, ChartNoAxesColumnIcon, EmptyState, ExpandMoreIcon } from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { type ReactNode, useLayoutEffect } from 'react'

import { useOpenList } from '#app/next/QueueParts.tsx'
import { useSidebarModel } from '#features/sidebar/api.ts'
import { useDocumentTitle } from '#lib/document-title.ts'
import { PageHeading } from '#lib/PageHeading.tsx'
import { QueryBoundary } from '#lib/QueryBoundary.tsx'

import { type InsightsReport, insightsQuery, isEmpty, rangeBounds } from './api.ts'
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
  ProjectsCard,
  RejectionReasonsCard,
  ReviewerLoadCard,
  StorageCard,
} from './Lists.tsx'
import { reportLabel } from './report-labels.ts'
import { ROUTE } from './routes.ts'
import { InsightsSort } from './sort.tsx'
import { Tiles } from './Tiles.tsx'

import styles from './Insights.module.css'

/** What each report shows, its main card first. */
const REPORT: Record<InsightsReport, (data: Insights.Report, days: number) => ReactNode> = {
  speed: (data, days) => (
    <>
      <ReviewCard data={data} />
      <DecisionCard data={data} />
      <ProcessingCard data={data} />
      <ReviewerLoadCard data={data} days={days} />
    </>
  ),
  outcomes: (data, days) => (
    <>
      <OutcomesCard data={data} />
      <ProjectsCard data={data} days={days} />
      <FailedCard data={data} days={days} />
      <FailureReasonsCard data={data} />
      <RejectionReasonsCard data={data} />
      <MostRejectedCard data={data} days={days} />
    </>
  ),
  waiting: (data) => (
    <>
      <BacklogCard data={data} />
      <OldestWaitingCard data={data} />
    </>
  ),
  flaky: (data, days) => (
    <>
      <FlakiestCard data={data} />
      <FlakyCard data={data} />
      <MostChangedCard data={data} days={days} />
      <IgnoreRegionsCard data={data} days={days} />
    </>
  ),
  projects: (data, days) => (
    <>
      <ProjectsCard data={data} days={days} />
      <StorageCard data={data} />
    </>
  ),
  reviewers: (data, days) => <ReviewerLoadCard data={data} days={days} />,
}

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en', { month: 'short', day: 'numeric' })

/** "Oct 25 to Nov 24": the days a range covers. */
function datesText(days: 7 | 30 | 90): string {
  const { from, to } = rangeBounds(days, Date.now())
  return `${day(from)} to ${day(to)}`
}

/**
 * Insights of the next design: the report chosen in the drawer (`?report=`), which also holds the
 * project and the time range. Without one it is the overview.
 */
export default function NextInsightsPage() {
  const { workspace } = useParams({ from: ROUTE })
  const search = useSearch({ from: ROUTE })
  const { report, range, project, sort } = search
  const label = reportLabel(report)
  useDocumentTitle(report ? label : 'Insights', workspace)
  const navigate = useNavigate()
  const { phone, openList } = useOpenList()
  const query = useQuery(insightsQuery(workspace, search))
  const { data: sidebar } = useSidebarModel(workspace)
  const projects = sidebar?.projects ?? []
  const known = projects.find((p) => p.slug === project)
  const scope = project ? (known?.name ?? project) : 'All projects'
  // The server answers 404 for a project it doesn't know: say which is missing.
  const unknownProject = Boolean(project && sidebar && !known)

  // Another report starts at its top.
  useLayoutEffect(() => {
    document.querySelector('#content')?.scrollTo({ top: 0 })
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as another report opens
  }, [report])

  const { report: _report, ...overview } = search
  return (
    <>
      <PageHeading
        {...(report
          ? {
              crumbs: [
                { label: 'Insights', link: { to: ROUTE, params: { workspace }, search: overview } },
              ],
            }
          : {})}
        title={report ? label : 'Insights'}
        actions={
          phone ? undefined : (
            <span className={styles.scope}>
              <span>{scope}</span>
              <span>{datesText(range)}</span>
            </span>
          )
        }
      />
      <div className={styles.body}>
        {phone ? (
          // The drawer has the project, the time range and the reports; a phone keeps it in a sheet.
          <Button onClick={openList} aria-haspopup="dialog">
            {scope}, {range} days
            <ExpandMoreIcon size={12} aria-hidden="true" />
          </Button>
        ) : null}
        <QueryBoundary
          query={query}
          announce="Loading insights"
          notFound={unknownProject ? 'Project not found' : 'Workspace not found'}
          rows={4}
        >
          {(data) =>
            isEmpty(data) ? (
              <EmptyState icon={<ChartNoAxesColumnIcon />} title="No data yet">
                Nothing was built or reviewed in the last {range} days. Try a longer range.
              </EmptyState>
            ) : (
              <InsightsSort
                text={sort}
                onChange={(next) =>
                  void navigate({
                    to: ROUTE,
                    params: { workspace },
                    search: { ...search, sort: next },
                    replace: true,
                  })
                }
              >
                {report ? (
                  <div key={report} className={styles.grid1}>
                    {REPORT[report](data, range)}
                  </div>
                ) : (
                  <>
                    <Tiles data={data} days={range} />
                    <div className={styles.grid}>
                      <ReviewCard data={data} />
                      <DecisionCard data={data} />
                      <OutcomesCard data={data} />
                      <FlakiestCard data={data} />
                    </div>
                  </>
                )}
              </InsightsSort>
            )
          }
        </QueryBoundary>
      </div>
    </>
  )
}
