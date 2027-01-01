import type { Review } from '@circi/api'
import {
  AlarmClockIcon,
  Button,
  CloseIcon,
  IconButton,
  Kbd,
  PanePlaceholder,
  PullRequestIcon,
  Text,
  Tooltip,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useSearch } from '@tanstack/react-router'
import { useState } from 'react'

import { useCrumbNames } from '#features/projects/crumb-names.ts'
import { PushPrompt } from '#features/pwa/PushPrompt.tsx'
import { authClient } from '#lib/auth-client.ts'
import { useDocumentTitle } from '#lib/document-title.ts'
import { findIn, useFindParam } from '#lib/find.ts'
import { FindField } from '#lib/FindField.tsx'
import { handFocusTo, leavesKeyToFocus, nextAfterRemoval } from '#lib/list-keys.ts'
import { crumbsFor, PageHeading } from '#lib/PageHeading.tsx'
import { PaneHandle, paneVars } from '#lib/PaneHandle.tsx'
import { QueryBoundary } from '#lib/QueryBoundary.tsx'
import { RelativeTime } from '#lib/RelativeTime.tsx'
import { copyLinkItem, menuEntries, openInNewTabItem, snoozeItems } from '#lib/row-menu.ts'
import { useShortcutHandlers } from '#lib/shortcuts.ts'
import type { SnoozeChoice } from '#lib/snooze.ts'
import { SnoozeMenu } from '#lib/SnoozeMenu.tsx'
import { usePaneWidth } from '#lib/stores/pane-store.ts'
import { useActionTarget } from '#lib/use-action-target.ts'
import { useClientLink } from '#lib/use-client-link.ts'
import { useListNavigation } from '#lib/use-list-navigation.ts'
import { usePhone } from '#lib/use-phone.ts'
import { useChoiceInAddress, useShowSelection } from '#lib/use-selection-in-address.ts'
import { useTrackedSelection } from '#lib/use-tracked-selection.ts'

import {
  firstName,
  groupRequests,
  isProcessing,
  isWaitingOnOther,
  requestFields,
  reviewsQuery,
  useApproveRequest,
  useDismissRequest,
  useNudgeRequest,
  useRequestReview,
  useSnoozeRequest,
  useUnsnoozeRequest,
} from './api.ts'
import { MemberPicker } from './MemberPicker.tsx'
import { ReviewDetail } from './ReviewDetail.tsx'
import { ReviewList } from './ReviewList.tsx'

import styles from './Reviews.module.css'

const ROUTE = '/workspaces/$workspace/reviews' as const

/** An icon button with its tooltip. A menu trigger passes its props (and ref) through it to the button. */
function TipButton({ label, ...props }: IconButton.Props) {
  return (
    <Tooltip content={label}>
      <IconButton label={label} {...props} />
    </Tooltip>
  )
}

/**
 * Reviews, Linear style: the list of review requests (340px) beside the selected one. The
 * selection is the `?review=` of the address, so it can be linked; J / K move it, Enter opens the
 * build. On a phone the list and the review take turns.
 */
export function ReviewsPage() {
  const listWidth = usePaneWidth('reviews-list')
  useDocumentTitle('Reviews')
  const { workspace } = useParams({ from: ROUTE })
  const { tab } = useSearch({ from: ROUTE })
  const navigate = useNavigate()
  const clientLink = useClientLink()
  const { data: session } = authClient.useSession()
  const userId = session?.user.id
  const query = useQuery(reviewsQuery(tab))
  const { data } = query
  const names = useCrumbNames(workspace)
  // The counts beside "Reviews" and the tabs are the same whichever tab is open.
  const forYou = useQuery({ ...reviewsQuery('for-you'), enabled: tab !== 'for-you' })
  const snoozedList = useQuery({ ...reviewsQuery('snoozed'), enabled: tab !== 'snoozed' })
  const inWorkspace = (list: { requests: Review.Request[] } | undefined) =>
    (list?.requests ?? []).filter((r) => r.workspace.slug === workspace).length
  const pending = inWorkspace(tab === 'for-you' ? data : forYou.data)
  const snoozedCount = inWorkspace(tab === 'snoozed' ? data : snoozedList.data)

  const approve = useApproveRequest()
  const snooze = useSnoozeRequest()
  const unsnooze = useUnsnoozeRequest()
  const dismiss = useDismissRequest()
  const requestReview = useRequestReview()
  const nudge = useNudgeRequest()
  const [nudged, setNudged] = useState<ReadonlySet<string>>(new Set())

  // This page is one workspace's reviews; the list spans all of the person's.
  const [find, setFind] = useFindParam()
  const inThisWorkspace = (data?.requests ?? []).filter((r) => r.workspace.slug === workspace)
  const requests = findIn(inThisWorkspace, find, requestFields)
  const groups = groupRequests(requests, tab, userId)
  const items = groups.flatMap((g) => g.items)
  // No review in the address: a desktop shows the first one (the pane is never an empty invitation
  // while there is something to read); a phone's list and review take turns, so it shows none.
  const phone = usePhone()
  const searchFor = (next: { tab?: Review.Tab; review?: string }) => ({
    to: ROUTE,
    params: { workspace },
    search: {
      tab: next.tab ?? tab,
      ...(next.review ? { review: next.review } : {}),
      ...(find.trim() ? { q: find.trim() } : {}),
    },
  })
  // The row goes at once, the address once the selection rests.
  const [chosen, setChosen] = useChoiceInAddress('review', JSON.stringify([workspace, tab]))
  const tracked = useTrackedSelection({
    items,
    getId: (r) => r.id,
    chosen,
    onChoose: setChosen,
    scope: JSON.stringify([workspace, tab, find]),
    first: chosen || phone ? undefined : items[0],
  })
  const { choose, act } = tracked
  // On a phone it is the whole page: a request that went away by itself leads back to the list.
  const selected = phone && tracked.lost ? undefined : tracked.selected
  useShowSelection(selected?.id)
  const snoozing = useActionTarget(items, (r) => r.id)
  const asking = useActionTarget(items, (r) => r.id)
  const waiting = selected !== undefined && isWaitingOnOther(selected, userId)
  const can = {
    snooze: tab === 'for-you',
    unsnooze: tab === 'snoozed',
  }

  const { listRef, rowProps } = useListNavigation({
    items,
    getId: (r) => r.id,
    selectedId: selected?.id,
    onSelect: (r) => choose(r.id),
  })

  const openBuild = (r: Review.Request) =>
    void navigate({
      to: '/$workspace/$project/builds/$number',
      params: {
        workspace: r.workspace.slug,
        project: r.project.slug,
        number: String(r.build.number),
      },
    })

  /**
   * Selects the request after one about to leave the list, in the same step as the change that
   * takes it out: by the time the server answers, the reader may be on another tab or page.
   */
  const leave = (r: Review.Request) => {
    const to = nextAfterRemoval(items, (item) => item.id, r.id)
    choose(to)
    if (to) handFocusTo(document.getElementById('reviews-list'), to)
  }
  // Approving and snoozing act at once and the toast offers Undo (the server takes them back).
  const doApprove = (request: Review.Request) => {
    leave(request)
    void approve.run({ request })
  }
  const doSnooze = (request: Review.Request, choice: SnoozeChoice) => {
    leave(request)
    void snooze.run({ request, choice })
  }
  const doUnsnooze = (request: Review.Request) => {
    leave(request)
    void unsnooze.run({ request })
  }
  const doDismiss = (request: Review.Request) => {
    leave(request)
    void dismiss.run({ request })
  }

  const empty = selected === undefined
  useShortcutHandlers({
    // Enter on a row opens the build (the row's own link would only select it); on a button
    // or a link elsewhere it keeps its meaning.
    open: (_action, event) => {
      const inRow = event.target instanceof Element && event.target.closest('[data-row-id]')
      if ((!inRow && leavesKeyToFocus(event)) || empty) return false
      act(openBuild)
      return undefined
    },
    snooze: () => {
      if (can.snooze) act(snoozing.openFor)
    },
    requestReview: () => {
      if (!waiting) act(asking.openFor)
    },
  })

  const doNudge = (r: Review.Request) =>
    void nudge.run(r).then((made) => {
      if (made) setNudged((ids) => new Set(ids).add(r.id))
    })

  /** A row's right-click menu: the header's buttons and the keys, for that request (the selection stays as it is). */
  const rowMenu = (r: Review.Request) => {
    const waitingOnOther = isWaitingOnOther(r, userId)
    const canApprove =
      !waitingOnOther && tab !== 'created' && tab !== 'reviewed' && !isProcessing(r.build)
    const href = clientLink({
      to: '/$workspace/$project/builds/$number',
      params: {
        workspace: r.workspace.slug,
        project: r.project.slug,
        number: String(r.build.number),
      },
    }).href
    return menuEntries([
      { label: 'Open review', onSelect: () => openBuild(r) },
      openInNewTabItem(href),
      copyLinkItem(href),
      canApprove && { label: 'Approve', onSelect: () => doApprove(r) },
      ...(tab === 'for-you' ? snoozeItems(true, (choice) => doSnooze(r, choice)) : []),
      tab === 'snoozed' && { label: 'Unsnooze', onSelect: () => doUnsnooze(r) },
      waitingOnOther &&
        !nudged.has(r.id) && {
          label: `Nudge ${firstName(r.reviewer.name)}`,
          onSelect: () => doNudge(r),
        },
    ])
  }

  const failed = [approve, snooze, unsnooze, dismiss, requestReview, nudge].find(
    (m) => m.error,
  )?.error
  const back = clientLink(searchFor({}))

  return (
    <>
      <PageHeading
        crumbs={crumbsFor(names)}
        title="Reviews"
        find={
          <FindField
            noun="reviews"
            value={find}
            onChange={setFind}
            disabled={find === '' && inThisWorkspace.length === 0}
          />
        }
        actions={
          selected ? (
            <>
              {waiting ? (
                <>
                  <span className={styles.waiting}>
                    Waiting on {selected.reviewer.name} · requested{' '}
                    <RelativeTime iso={selected.createdAt} />
                  </span>
                  <Button
                    key={selected.id}
                    size="sm"
                    disabled={nudged.has(selected.id)}
                    loading={nudge.pending}
                    onClick={() => doNudge(selected)}
                  >
                    {nudged.has(selected.id)
                      ? 'Nudged'
                      : `Nudge ${firstName(selected.reviewer.name)}`}
                  </Button>
                </>
              ) : null}
            </>
          ) : undefined
        }
      />
      <PushPrompt hasReview={pending > 0} />
      <QueryBoundary query={query} announce="Loading reviews" rows={4}>
        {() => (
          <div className={styles.frame}>
            <div
              className={styles.layout}
              data-selected={selected ? 'true' : 'false'}
              style={paneVars({ '--circi-reviews-width': ['reviews-list', listWidth] })}
            >
              <ReviewList
                workspace={workspace}
                userId={userId}
                tab={tab}
                pending={pending}
                snoozed={snoozedCount}
                groups={groups}
                selectedId={selected?.id}
                listRef={listRef}
                rowProps={rowProps}
                find={find}
                onFind={setFind}
                hasRequests={inThisWorkspace.length > 0}
                linkTo={(id) => clientLink(searchFor({ review: id }))}
                rowMenu={rowMenu}
                onTab={(next) =>
                  void navigate({
                    ...searchFor({ tab: next }),
                    search: { tab: next, ...(find.trim() ? { q: find.trim() } : {}) },
                  })
                }
              />
              <PaneHandle
                pane="reviews-list"
                cssVar="--circi-reviews-width"
                at="var(--circi-reviews-width)"
              />
              <section className={styles.detail} aria-label="Selected review">
                {failed ? (
                  <Text tone="failed" role="alert">
                    {failed.message}
                  </Text>
                ) : null}
                {selected ? (
                  <ReviewDetail
                    // One per request: a focused button goes with it, and so does an open menu.
                    key={selected.id}
                    request={selected}
                    backHref={back.href}
                    onBack={back.onClick}
                  >
                    {can.unsnooze ? (
                      <Button size="sm" onClick={() => doUnsnooze(selected)}>
                        Unsnooze
                      </Button>
                    ) : null}
                    {can.snooze ? (
                      <SnoozeMenu
                        open={snoozing.target === selected}
                        onOpenChange={(open) =>
                          open ? snoozing.openFor(selected) : snoozing.close()
                        }
                        onSnooze={(choice) => doSnooze(selected, choice)}
                        trigger={
                          <TipButton label="Snooze" aria-keyshortcuts="h">
                            <AlarmClockIcon size={16} />
                          </TipButton>
                        }
                      />
                    ) : null}
                    {tab === 'reviewed' || waiting ? null : (
                      <TipButton label="Dismiss" onClick={() => doDismiss(selected)}>
                        <CloseIcon size={16} />
                      </TipButton>
                    )}
                  </ReviewDetail>
                ) : items.length > 0 ? (
                  <PanePlaceholder
                    icon={<PullRequestIcon />}
                    detail="Pick a build from the list to read it here."
                    hint={
                      <>
                        <Kbd>J</Kbd> <Kbd>K</Kbd> move through the list · <Kbd>↵</Kbd> open the
                        review
                      </>
                    }
                  >
                    Select a review
                  </PanePlaceholder>
                ) : null}
              </section>
            </div>
          </div>
        )}
      </QueryBoundary>
      <MemberPicker
        workspace={workspace}
        project={(asking.target ?? selected)?.project.slug}
        open={asking.target !== undefined}
        onOpenChange={(open) => {
          if (!open) asking.close()
        }}
        onPick={(member) => {
          if (asking.target) void requestReview.run({ request: asking.target, reviewer: member })
        }}
      />
    </>
  )
}
