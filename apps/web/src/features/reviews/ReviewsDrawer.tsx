import type { Review } from '@circi/api'
import { Button, Footprint, SegmentedControl, StatusIcon } from '@circi/ui'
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
  useDrawerFind,
} from '#app/next/DrawerParts.tsx'
import { buildHeading } from '#features/builds/build-title.ts'
import { useWorkspaces } from '#features/sidebar/use-workspaces.ts'
import { Age } from '#lib/RelativeTime.tsx'
import { useSelectionStore } from '#lib/stores/selection-store.ts'
import { useChosenWorkspace } from '#lib/stores/workspace-store.ts'
import { useClientLink } from '#lib/use-client-link.ts'
import { useShownSelection } from '#lib/use-selection-in-address.ts'

import {
  overdueFor,
  requestStatus,
  reviewsQuery,
  snoozedLabel,
  validateReviewsSearch,
} from './api.ts'
import { useAskingReviewActions } from './use-asking-review-actions.tsx'
import type { useReviewActions } from './use-review-actions.ts'
import { sectionKey, useReviewSections } from './use-review-sections.ts'

const TABS: readonly Review.Tab[] = ['for-you', 'reviewed', 'created']

/**
 * Reviews' drawer: the workspace's review requests of you, the ones you answered and the ones you
 * made, most urgent first, and a link to everyone's. On the Reviews page its tabs are the page's own.
 */
export function ReviewsDrawer() {
  const navigate = useNavigate()
  const clientLink = useClientLink()
  const location = useRouterState({ select: (s) => s.location })
  const { workspace } = useWorkspaces(useChosenWorkspace())
  const slug = workspace?.slug ?? ''
  const onPage = areaOf(location.pathname) === 'reviews'
  const search = validateReviewsSearch(location.search)
  const shown = useShownSelection(search.review)
  const [elsewhere, setElsewhere] = useState<Review.Tab>('for-you')
  const pageTab = onPage ? search.tab : elsewhere
  // What is snoozed is a section under what waits for you, not a tab of its own.
  const tab = pageTab === 'snoozed' ? 'for-you' : pageTab
  const find = useDrawerFind('reviews', onPage)
  const q = find.text.trim()
  const { query, sections, total, userId } = useReviewSections(slug, tab, q)
  const open = useQuery({ ...reviewsQuery('for-you'), enabled: tab !== 'for-you' })
  const waiting = ((tab === 'for-you' ? query : open).data?.requests ?? []).filter(
    (r) => r.workspace.slug === slug,
  ).length
  const actions = useAskingReviewActions({
    userId,
    // The page's selection moves on only when it is this one.
    leave: (r) => useSelectionStore.getState().leave?.(r.id),
  })

  const linkTo = (next: Review.Tab) => ({
    to: '/workspaces/$workspace/reviews' as const,
    params: { workspace: slug },
    search: { tab: next, ...(q ? { q } : {}) },
  })
  const choose = (value: string) => {
    const next = TABS.find((t) => t === value)
    if (!next) return
    if (onPage) void navigate({ ...linkTo(next), replace: true })
    else setElsewhere(next)
  }
  const everyone = clientLink(linkTo('all-open'))

  return (
    <>
      <DrawerHead title="Reviews" actions={find.button} />
      <DrawerBar>
        <SegmentedControl
          fill
          label="Show"
          value={tab === 'all-open' ? undefined : tab}
          onChange={choose}
          options={[
            { value: 'for-you', label: waiting > 0 ? `To review ${waiting}` : 'To review' },
            { value: 'reviewed', label: 'Reviewed' },
            { value: 'created', label: 'Created' },
          ]}
        />
        {find.field}
      </DrawerBar>
      <DrawerBody current={onPage ? shown : undefined}>
        <DrawerQuery query={query} announce="Loading reviews">
          {() => {
            if (sections.length > 0)
              return sections.map((s) => (
                <DrawerSection
                  key={s.id}
                  id={sectionKey(s)}
                  label={s.label}
                  count={s.items.length}
                  startsOpen={s.startsOpen || pageTab === s.tab}
                >
                  <DrawerList label={s.label}>
                    {s.items.map((r) => (
                      <Row
                        key={r.id}
                        request={r}
                        tab={s.tab}
                        find={q}
                        current={onPage && shown === r.id}
                        menu={actions.menu(r, s.tab)}
                      />
                    ))}
                  </DrawerList>
                </DrawerSection>
              ))
            if (total > 0) return <DrawerEmpty title="No review matches" />
            return tab === 'for-you' ? (
              <DrawerEmpty title="Nothing to review">
                Builds that someone asks you to review land here.
              </DrawerEmpty>
            ) : (
              <DrawerEmpty title="Nothing here yet" />
            )
          }}
        </DrawerQuery>
        {tab === 'all-open' || !slug ? null : (
          <Button variant="ghost" size="sm" href={everyone.href} onClick={everyone.onClick}>
            Everyone's open reviews
          </Button>
        )}
      </DrawerBody>
      {actions.question}
    </>
  )
}

function Row({ request: r, tab, find, current, menu }: Row.Props) {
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
        search: { tab, review: r.id, ...(find ? { q: find } : {}) },
      }}
      current={current}
      menu={menu}
      lead={<StatusIcon status={status} label={label} size={16} />}
      title={r.build.title || buildHeading(r.build.number, r.build.title)}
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
    /** The find text, which its link keeps. */
    find: string
    current: boolean
    menu: useReviewActions.Entries
  }
}
