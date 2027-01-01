import type { Review } from '@circi/api'
import { Footprint, SegmentedControl, StatusIcon } from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useState } from 'react'

import { areaOf } from '#app/next/areas.ts'
import {
  DrawerBar,
  DrawerBody,
  DrawerEmpty,
  DrawerHead,
  DrawerList,
  DrawerQuery,
  DrawerRow,
  DrawerSection,
} from '#app/next/DrawerParts.tsx'
import { buildHeading } from '#features/builds/build-title.ts'
import { useWorkspaces } from '#features/sidebar/use-workspaces.ts'
import { Age } from '#lib/RelativeTime.tsx'
import { useChosenWorkspace } from '#lib/stores/workspace-store.ts'
import { useShownSelection } from '#lib/use-selection-in-address.ts'

import {
  overdueFor,
  requestStatus,
  reviewsQuery,
  snoozedLabel,
  validateReviewsSearch,
} from './api.ts'

const TABS = ['for-you', 'reviewed', 'created'] as const
type Tab = (typeof TABS)[number]
const isTab = (value: string): value is Tab => TABS.some((t) => t === value)

/**
 * Reviews' drawer: the workspace's review requests of you, the ones you answered and the ones you
 * made, most urgent first. On the Reviews page its tabs are the page's own.
 */
export function ReviewsDrawer() {
  const navigate = useNavigate()
  const location = useRouterState({ select: (s) => s.location })
  const { workspace } = useWorkspaces(useChosenWorkspace())
  const slug = workspace?.slug ?? ''
  const onPage = areaOf(location.pathname) === 'reviews'
  const search = validateReviewsSearch(location.search)
  const shown = useShownSelection(search.review)
  const [elsewhere, setElsewhere] = useState<Tab>('for-you')
  // The page has two more tabs (All open, Snoozed); under them the drawer stays on what waits for you.
  const tab = onPage ? (isTab(search.tab) ? search.tab : 'for-you') : elsewhere
  const query = useQuery(reviewsQuery(tab))
  const open = useQuery({ ...reviewsQuery('for-you'), enabled: tab !== 'for-you' })
  const snoozed = useQuery({ ...reviewsQuery('snoozed'), enabled: tab === 'for-you' })
  const here = (list: Review.List | undefined) =>
    list?.requests.filter((r) => r.workspace.slug === slug) ?? []
  const waiting = here((tab === 'for-you' ? query : open).data).length

  const choose = (value: string) => {
    if (!isTab(value)) return
    if (onPage)
      void navigate({
        to: '/workspaces/$workspace/reviews',
        params: { workspace: slug },
        search: { tab: value },
        replace: true,
      })
    else setElsewhere(value)
  }

  const section = (id: string, label: string, requests: Review.Request[], from: Review.Tab) =>
    requests.length === 0 ? null : (
      <DrawerSection
        key={id}
        id={`reviews-${id}`}
        label={label}
        count={requests.length}
        startsOpen={id !== 'snoozed'}
      >
        <DrawerList label={label}>
          {requests.map((r) => (
            <Row key={r.id} request={r} tab={from} current={onPage && shown === r.id} />
          ))}
        </DrawerList>
      </DrawerSection>
    )

  return (
    <>
      <DrawerHead title="Reviews" />
      <DrawerBar>
        <SegmentedControl
          fill
          label="Show"
          value={tab}
          onChange={choose}
          options={[
            { value: 'for-you', label: waiting > 0 ? `To review ${waiting}` : 'To review' },
            { value: 'reviewed', label: 'Reviewed' },
            { value: 'created', label: 'Created' },
          ]}
        />
      </DrawerBar>
      <DrawerBody current={onPage ? shown : undefined}>
        <DrawerQuery query={query} announce="Loading reviews">
          {(list) => {
            const requests = here(list)
            const asleep = tab === 'for-you' ? here(snoozed.data) : []
            if (requests.length + asleep.length === 0)
              return tab === 'for-you' ? (
                <DrawerEmpty title="Nothing to review">
                  Builds that someone asks you to review land here.
                </DrawerEmpty>
              ) : (
                <DrawerEmpty title="Nothing here yet" />
              )
            if (tab === 'for-you')
              return [
                section(
                  'overdue',
                  'Overdue',
                  requests.filter((r) => r.overdueByMs > 0),
                  tab,
                ),
                section(
                  'on-time',
                  'On time',
                  requests.filter((r) => !(r.overdueByMs > 0)),
                  tab,
                ),
                section('snoozed', 'Snoozed', asleep, 'snoozed'),
              ]
            if (tab === 'created') return section('waiting', 'Waiting', requests, tab)
            return [
              section(
                'rejected',
                'Rejected',
                requests.filter((r) => r.decision === 'rejected'),
                tab,
              ),
              section(
                'approved',
                'Approved',
                requests.filter((r) => r.decision === 'approved'),
                tab,
              ),
              // Closed without a decision of yours: someone else decided, or a newer build came.
              section(
                'closed',
                'Closed',
                requests.filter((r) => r.decision === null),
                tab,
              ),
            ]
          }}
        </DrawerQuery>
      </DrawerBody>
    </>
  )
}

function Row({ request: r, tab, current }: Row.Props) {
  const [now] = useState(() => Date.now())
  const { status, label } = requestStatus(r)
  const late = overdueFor(r.overdueByMs)
  // The list's first screenshot, the one that changed most.
  const shot = r.build.preview?.[0]
  return (
    <DrawerRow
      link={{
        to: '/workspaces/$workspace/reviews',
        params: { workspace: r.workspace.slug },
        search: { tab, review: r.id },
      }}
      current={current}
      lead={<StatusIcon status={status} label={label} size={16} />}
      title={buildHeading(r.build.number, r.build.title)}
      detail={r.build.title ? `${r.project.name} #${r.build.number}` : r.project.name}
      meta={
        tab === 'snoozed' && r.snoozedUntil ? (
          snoozedLabel(r.snoozedUntil, now)
        ) : late ? (
          `${late} over`
        ) : (
          <Age iso={r.closedAt ?? r.createdAt} />
        )
      }
      trail={
        shot ? <Footprint status={shot.status} footprint={shot.footprint ?? null} /> : undefined
      }
    />
  )
}

namespace Row {
  export interface Props {
    request: Review.Request
    /** The page's tab that lists it, for its link. */
    tab: Review.Tab
    current: boolean
  }
}
