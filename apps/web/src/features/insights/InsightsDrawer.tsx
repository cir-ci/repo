import type { Insights } from '@circi/api'
import {
  ChartNoAxesColumnIcon,
  ClockIcon,
  EyeIcon,
  type IconProps,
  LayersIcon,
  NavItem,
  ReviewsAreaIcon,
  SegmentedControl,
  Select,
  TriageIcon,
  UsersIcon,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useRouter, useRouterState } from '@tanstack/react-router'
import { type ComponentType, useState } from 'react'

import { areaOf } from '#app/next/areas.ts'
import { DrawerBar, DrawerBody, DrawerHead, DrawerSection } from '#app/next/DrawerParts.tsx'
import { useDrawer } from '#app/next/use-drawer.ts'
import { useSidebarModel } from '#features/sidebar/api.ts'
import { useWorkspaces } from '#features/sidebar/use-workspaces.ts'
import { useChosenWorkspace } from '#lib/stores/workspace-store.ts'
import { isPlainClick } from '#lib/use-client-link.ts'

import {
  formatCount,
  formatHours,
  insightsQuery,
  type InsightsReport,
  type InsightsSearch,
  parseRange,
  RANGE_OPTIONS,
  validateInsightsSearch,
} from './api.ts'
import { showReport } from './report-view.ts'

const ALL = '__all__'

/** Each report: a part of the Insights page, and the figure that sums it up. */
const REPORTS: readonly {
  id: InsightsReport | undefined
  label: string
  icon: ComponentType<IconProps>
  figure?: (data: Insights.Report) => [value: string, unit: string] | undefined
}[] = [
  { id: undefined, label: 'Overview', icon: ChartNoAxesColumnIcon },
  {
    id: 'speed',
    label: 'Review speed',
    icon: ClockIcon,
    figure: ({ summary }) =>
      summary.medianReviewHours === null
        ? undefined
        : [formatHours(summary.medianReviewHours), 'median to first review'],
  },
  {
    id: 'outcomes',
    label: 'Outcomes',
    icon: ReviewsAreaIcon,
    figure: ({ summary }) => [formatCount(summary.buildsFinished), 'finished builds'],
  },
  {
    id: 'waiting',
    label: 'Waiting for review',
    icon: EyeIcon,
    figure: (data) => [formatCount(data.waitingNow), 'waiting now'],
  },
  {
    id: 'flaky',
    label: 'Flaky screenshots',
    icon: TriageIcon,
    figure: ({ weeks }) => {
      const last = weeks.at(-1)
      return last ? [formatCount(last.flaky), 'flaky'] : undefined
    },
  },
  {
    id: 'projects',
    label: 'Projects',
    icon: LayersIcon,
    figure: ({ projectsComparison: p }) =>
      p.length === 0 ? undefined : [formatCount(p.length), 'projects'],
  },
  { id: 'reviewers', label: 'Reviewer load', icon: UsersIcon },
]

/** Insights' drawer: which project and how long a time, then the reports with their main figure. */
export function InsightsDrawer() {
  const navigate = useNavigate()
  const router = useRouter()
  const location = useRouterState({ select: (s) => s.location })
  const { workspace } = useWorkspaces(useChosenWorkspace())
  const slug = workspace?.slug ?? ''
  const onPage = areaOf(location.pathname) === 'insights'
  const [elsewhere, setElsewhere] = useState<InsightsSearch>({ range: 30 })
  const search = onPage ? validateInsightsSearch(location.search) : elsewhere
  const projects = useSidebarModel(workspace?.slug).data?.projects ?? []
  // A pointer passing over the rail doesn't load the report: its figures come once it is open, or on
  // its page.
  const peeking = useDrawer().mode === 'peek' && !onPage
  const { data } = useQuery({
    ...insightsQuery(slug, search),
    enabled: workspace !== undefined && !peeking,
  })

  const change = (next: InsightsSearch) => {
    if (onPage)
      void navigate({
        to: '/workspaces/$workspace/insights',
        params: { workspace: slug },
        search: next,
      })
    else setElsewhere(next)
  }
  const { project: _project, ...everywhere } = search
  const { report: _report, ...whole } = search

  return (
    <>
      <DrawerHead title="Insights" />
      <DrawerBar>
        <Select
          label="Project"
          hideLabel
          items={[
            { value: ALL, label: 'All projects' },
            ...projects.map((p) => ({ value: p.slug, label: p.name })),
          ]}
          value={search.project ?? ALL}
          onValueChange={(v) => change(v === ALL ? everywhere : { ...search, project: v })}
        />
        <SegmentedControl
          fill
          label="Time range"
          options={RANGE_OPTIONS}
          value={String(search.range)}
          onChange={(v) => change({ ...search, range: parseRange(v) })}
        />
      </DrawerBar>
      <DrawerBody current={search.report}>
        <nav aria-label="Reports">
          <DrawerSection id="insights-reports" label="Reports">
            {REPORTS.map((r) => {
              const link = {
                to: '/workspaces/$workspace/insights',
                params: { workspace: slug },
                search: r.id === undefined ? whole : { ...whole, report: r.id },
              } as const
              const figure = data ? r.figure?.(data) : undefined
              return (
                <NavItem
                  key={r.label}
                  icon={<r.icon />}
                  href={router.buildLocation(link).href}
                  selected={onPage && search.report === r.id}
                  {...(figure ? { count: figure[0], countLabel: figure[1] } : {})}
                  onClick={(event) => {
                    if (!isPlainClick(event)) return
                    event.preventDefault()
                    // The address stays the same, so the page wouldn't move by itself.
                    if (onPage && search.report === r.id) showReport(r.id)
                    // The page brings the report into view itself.
                    void navigate({ ...link, resetScroll: r.id === undefined })
                  }}
                >
                  {r.label}
                </NavItem>
              )
            })}
          </DrawerSection>
        </nav>
      </DrawerBody>
    </>
  )
}
