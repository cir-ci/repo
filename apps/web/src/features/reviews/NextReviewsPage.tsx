import type { Build, Review } from '@circi/api'
import { isAwaited } from '@circi/core'
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  Footprint,
  IconButton,
  Kbd,
  Menu,
  NoResults,
  ReviewsAreaIcon,
  RowMenuIcon,
  StatusChip,
  StatusIcon,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useParams, useRouter, useSearch } from '@tanstack/react-router'
import type { ReactNode } from 'react'

import {
  KeyHint,
  QueueArticle,
  QueueBar,
  QueueBarSpace,
  QueueHead,
  QueueLoading,
  QueuePartError,
  QueueQuote,
  useOpenList,
} from '#app/next/QueueParts.tsx'
import { activityQuery, commentsQuery } from '#features/builds/api/discussion.ts'
import { buildQuery } from '#features/builds/api/index.ts'
import { buildHeading } from '#features/builds/build-title.ts'
import { undecidedNames } from '#features/builds/review-model.ts'
import { useProjectMark } from '#features/integrations/ProjectMark.tsx'
import { PushPrompt } from '#features/pwa/PushPrompt.tsx'
import { useDocumentTitle } from '#lib/document-title.ts'
import { PageHeading } from '#lib/PageHeading.tsx'
import { QueryBoundary } from '#lib/QueryBoundary.tsx'
import { RelativeTime, useNow } from '#lib/RelativeTime.tsx'
import { copyText, menuEntries, separator } from '#lib/row-menu.ts'
import { useShortcutHandlers } from '#lib/shortcuts.ts'
import { SnoozeMenu } from '#lib/SnoozeMenu.tsx'
import { useReviewQueueStore } from '#lib/stores/review-queue-store.ts'
import { useActionTarget } from '#lib/use-action-target.ts'
import { useClientLink } from '#lib/use-client-link.ts'
import { useQueuePane } from '#lib/use-queue-pane.ts'
import { useKeptItem } from '#lib/use-selection-in-address.ts'
import { useStays } from '#lib/use-stays.ts'

import {
  changeSummary,
  firstName,
  isProcessing,
  isWaitingOnOther,
  reasonLabel,
  requestRef,
  requestStatus,
  reviewsQuery,
} from './api.ts'
import { ChangedShots, changedShots } from './ChangedShots.tsx'
import { MemberPicker } from './MemberPicker.tsx'
import { dueFact, mergeFact, reviewerLines } from './review-facts.ts'
import { useAskingReviewActions } from './use-asking-review-actions.tsx'
import { reviewLink, type useReviewActions, waitsForReview } from './use-review-actions.ts'
import { useReviewSections } from './use-review-sections.ts'

import styles from './NextReviewsPage.module.css'

const ROUTE = '/workspaces/$workspace/reviews' as const
/** Changed screenshots in the brief; the review has the rest. */
const SHOTS = 6

const idOf = (r: Review.Request) => r.id

/**
 * Reviews of the next design: the drawer is the queue, the page is the brief of the build chosen
 * there (when it is due, who is on it, what changed) and the way into its review.
 */
export default function NextReviewsPage() {
  useDocumentTitle('Reviews')
  const { workspace } = useParams({ from: ROUTE })
  const { tab, q = '' } = useSearch({ from: ROUTE })
  const navigate = useNavigate()
  const router = useRouter()
  const home = useClientLink()({ to: '/' })
  const list = useOpenList()
  const keep = useKeptItem('review')
  const { query, sections, walk: items, total, userId } = useReviewSections(workspace, tab, q, keep)
  const forYou = useQuery(reviewsQuery('for-you')).data
  const pending = forYou?.requests.filter((r) => r.workspace.slug === workspace).length ?? 0

  const { selected, choose, act, leave, awaiting, place } = useQueuePane({
    items,
    getId: idOf,
    scope: JSON.stringify([workspace, tab, q]),
    param: 'review',
    onOpen: (r) => actions.open(r),
  })

  /** The review shows its build's place in this queue (`useReviewQueue`). */
  const remember = () =>
    useReviewQueueStore.getState().setQueue({
      builds: items.map((r) => ({
        workspace: r.workspace.slug,
        project: r.project.slug,
        number: r.build.number,
        title: r.build.title,
      })),
      from: router.buildLocation({
        to: ROUTE,
        params: { workspace },
        search: { tab, ...(q ? { q } : {}) },
      }).href,
    })
  const actions = useAskingReviewActions({ userId, leave, onOpen: remember })
  const snoozing = useActionTarget(items, idOf)
  const asking = useActionTarget(items, idOf)
  const canAsk = selected !== undefined && !isWaitingOnOther(selected, userId)

  const canApprove = selected !== undefined && actions.canApprove(selected, tab)

  useShortcutHandlers({
    snooze: () => {
      if (tab === 'for-you') act(snoozing.openFor)
      else if (tab === 'snoozed') act(actions.unsnooze)
    },
    requestReview: () => {
      if (canAsk) act(asking.openFor)
    },
    approveAll: () => {
      if (!canApprove) return false
      act(actions.approve)
      return undefined
    },
  })

  const gone = awaiting && !q && query.isFetchedAfterMount

  const nothing = () => {
    if (gone)
      return (
        <EmptyState
          icon={<ReviewsAreaIcon />}
          title="That review isn't here"
          action={
            items.length > 0 ? (
              <Button onClick={() => choose(undefined)}>Go to the first review</Button>
            ) : undefined
          }
        >
          It was answered or withdrawn, or it is in another list.
        </EmptyState>
      )
    if (total > 0 && sections.length === 0)
      return (
        <NoResults
          noun="review"
          query={q}
          onClear={() =>
            void navigate({ to: ROUTE, params: { workspace }, search: { tab }, replace: true })
          }
        />
      )
    if (sections.length > 0)
      return (
        <EmptyState
          icon={<ReviewsAreaIcon />}
          title={tab === 'for-you' ? 'Nothing to review now' : 'Choose a review'}
          {...(list.phone
            ? {
                action: (
                  <Button variant="primary" onClick={list.openList}>
                    Open the list
                  </Button>
                ),
              }
            : {})}
        >
          What is left is in a folded group of the list.
        </EmptyState>
      )
    return (
      <EmptyState
        icon={<ReviewsAreaIcon />}
        title={tab === 'for-you' ? 'Nothing to review' : 'Nothing here yet'}
        action={
          <Button href={home.href} onClick={home.onClick}>
            Go to builds
          </Button>
        }
      >
        {EMPTY[tab]}
      </EmptyState>
    )
  }

  return (
    <>
      <PageHeading
        {...(selected
          ? { crumbs: [{ label: 'Reviews', link: { to: ROUTE, params: { workspace } } }] }
          : {})}
        title={selected ? buildHeading(selected.build.number, selected.build.title) : 'Reviews'}
        actions={
          selected ? (
            <>
              {place && !list.phone ? (
                <span className={styles.place}>
                  {place.at} of {place.of}
                </span>
              ) : null}
              <Menu
                key={selected.id}
                trigger={
                  <IconButton label="More actions">
                    <RowMenuIcon />
                  </IconButton>
                }
                items={menuEntries([
                  ...actions.menu(selected, tab),
                  separator,
                  {
                    label: 'Copy branch',
                    onSelect: () => void copyText(requestRef(selected.build), 'Branch'),
                  },
                  canAsk && {
                    label: 'Request review',
                    onSelect: () => asking.openFor(selected),
                  },
                  tab !== 'reviewed' &&
                    canAsk && { label: 'Dismiss', onSelect: () => actions.dismiss(selected) },
                ])}
              />
            </>
          ) : undefined
        }
      />
      <PushPrompt hasReview={pending > 0} />
      <QueryBoundary query={query} announce="Loading reviews" rows={6}>
        {() =>
          selected ? (
            <>
              <Actions
                request={selected}
                tab={tab}
                userId={userId}
                actions={actions}
                snoozeOpen={snoozing.target === selected}
                onSnoozeOpenChange={(open) =>
                  open ? snoozing.openFor(selected) : snoozing.close()
                }
                onAsk={canAsk ? () => asking.openFor(selected) : undefined}
                onOpen={remember}
              />
              <Brief key={selected.id} request={selected} userId={userId} onOpen={remember} />
            </>
          ) : (
            nothing()
          )
        }
      </QueryBoundary>
      <MemberPicker
        workspace={workspace}
        project={(asking.target ?? selected)?.project.slug}
        open={asking.target !== undefined}
        onOpenChange={(open) => {
          if (!open) asking.close()
        }}
        onPick={(member) => {
          if (asking.target) actions.requestReview(asking.target, member)
        }}
      />
      {actions.question}
    </>
  )
}

const EMPTY: Record<Review.Tab, string> = {
  'for-you': 'When someone asks you to review a build, it waits here.',
  reviewed: 'Builds you approved or rejected appear here.',
  created: 'Builds you asked someone to review appear here until they answer.',
  'all-open': 'Nobody in this workspace waits for a review.',
  snoozed: 'Reviews you put off wait here until they come back.',
}

/** The build's detail, asked for once the request has stayed on screen. */
function useDetail(r: Review.Request) {
  return useQuery({
    ...buildQuery(r.workspace.slug, r.project.slug, r.build.number),
    enabled: useStays(),
  })
}

const changedCount = ({ changes }: Review.Request) =>
  changes.changed + changes.added + changes.removed

function Actions(props: Actions.Props) {
  return (
    <QueueBar id={props.request.id} label="Review actions">
      <ActionButtons key={props.request.id} {...props} />
    </QueueBar>
  )
}

function ActionButtons({
  request: r,
  tab,
  userId,
  actions,
  snoozeOpen,
  onSnoozeOpenChange,
  onAsk,
  onOpen,
}: Actions.Props) {
  const clientLink = useClientLink()
  const { phone } = useOpenList()
  const link = clientLink(reviewLink(r))
  const detail = useDetail(r).data
  const all = changedCount(r)
  const left = detail ? undecidedNames(detail.diffs, detail.build.reviewStatus).length : all
  const waits = waitsForReview(r.build)
  const onOther = isWaitingOnOther(r, userId)
  return (
    <>
      <Button
        variant="primary"
        href={link.href}
        onClick={(event) => {
          onOpen()
          link.onClick(event)
        }}
      >
        {waits && !onOther ? (left < all ? 'Continue review' : 'Start review') : 'Open review'}
        <KeyHint narrow>
          <Kbd>↵</Kbd>
        </KeyHint>
      </Button>
      {actions.canApprove(r, tab) && !phone ? (
        <Button aria-keyshortcuts="shift+a" onClick={() => actions.approve(r)}>
          {left > 1 ? `Approve all ${left}` : 'Approve'}
          <KeyHint narrow>
            <Kbd>⇧A</Kbd>
          </KeyHint>
        </Button>
      ) : null}
      {onOther ? (
        <Button
          disabled={actions.nudged.has(r.id)}
          loading={actions.nudging}
          onClick={() => actions.nudge(r)}
        >
          {actions.nudged.has(r.id) ? 'Nudged' : `Nudge ${firstName(r.reviewer.name)}`}
        </Button>
      ) : null}
      <QueueBarSpace />
      {onAsk && phone && tab === 'snoozed' ? (
        <Menu
          trigger={
            <IconButton label="More actions">
              <RowMenuIcon />
            </IconButton>
          }
          items={[{ label: 'Request review', onSelect: onAsk }]}
        />
      ) : onAsk ? (
        <Button variant="ghost" aria-keyshortcuts="shift+r" onClick={onAsk}>
          Request review
          <KeyHint>
            <Kbd>⇧R</Kbd>
          </KeyHint>
        </Button>
      ) : null}
      {tab === 'for-you' ? (
        <SnoozeMenu
          open={snoozeOpen}
          onOpenChange={onSnoozeOpenChange}
          onSnooze={(choice) => actions.snooze(r, choice)}
          trigger={
            <Button variant="ghost" aria-keyshortcuts="h">
              Snooze
              <KeyHint>
                <Kbd>H</Kbd>
              </KeyHint>
            </Button>
          }
        />
      ) : null}
      {tab === 'snoozed' ? (
        <Button variant="ghost" aria-keyshortcuts="h" onClick={() => actions.unsnooze(r)}>
          Unsnooze
          <KeyHint>
            <Kbd>H</Kbd>
          </KeyHint>
        </Button>
      ) : null}
    </>
  )
}

namespace Actions {
  export interface Props {
    request: Review.Request
    tab: Review.Tab
    userId: string | undefined
    actions: useReviewActions.Result
    snoozeOpen: boolean
    onSnoozeOpenChange: (open: boolean) => void
    onAsk: (() => void) | undefined
    onOpen: () => void
  }
}

/** What to know before opening the review. */
function Brief({
  request: r,
  userId,
  onOpen,
}: {
  request: Review.Request
  userId: string | undefined
  onOpen: () => void
}) {
  const query = useDetail(r)
  const projectMark = useProjectMark(r.workspace.slug)
  const detail = query.data
  const author = detail?.build.author
  const { status, label } = requestStatus(r)
  const reason = reasonLabel(r, userId)
  return (
    <QueueArticle id={r.id} wide>
      <QueueHead
        id={r.id}
        lead={
          author ? (
            <Avatar
              type="user"
              id={detail.authorUserId ?? author.login}
              name={author.name ?? author.login}
              image={author.avatarUrl}
              size={28}
            />
          ) : (
            <span className={styles.face}>
              {detail ? projectMark(r.project.slug, r.project.name) : null}
            </span>
          )
        }
        title={r.build.title ?? buildHeading(r.build.number, null)}
        status={<StatusChip status={status}>{label}</StatusChip>}
      >
        <span className={styles.about}>
          <span>
            {author ? `${author.name ?? author.login} in ` : ''}
            {r.project.name}
          </span>
          <span className={styles.mono}>{requestRef(r.build)}</span>
          <span className={styles.mono}>{r.build.commitSha.slice(0, 7)}</span>
          {r.build.name === 'default' ? null : <span>{r.build.name}</span>}
          {detail ? <RelativeTime iso={detail.build.createdAt} /> : null}
          {reason ? <Badge shape="tag">{reason}</Badge> : null}
        </span>
      </QueueHead>
      <Facts request={r} detail={detail} />
      <section className={styles.section} aria-labelledby={`changed-${r.id}`}>
        <h3 id={`changed-${r.id}`} className={styles.sectionTitle}>
          Changed screenshots
          <span className={styles.count}>{decidedText(r, detail)}</span>
        </h3>
        {detail ? (
          <Shots request={r} detail={detail} onOpen={onOpen} />
        ) : query.isError ? (
          <>
            <Previews request={r} />
            <QueuePartError onRetry={() => void query.refetch()}>
              The screenshots couldn't be loaded.
            </QueuePartError>
          </>
        ) : changedCount(r) > 0 ? (
          <QueueLoading label="Loading the changed screenshots" />
        ) : null}
        <p className={styles.quiet}>{restText(r)}</p>
      </section>
      <LatestComments request={r} />
    </QueueArticle>
  )
}

/** "2 of 5 decided", or how many changed. */
function decidedText(r: Review.Request, detail: Build.Detail | undefined): string {
  const all = changedCount(r)
  if (!detail) return String(all)
  const decided = all - undecidedNames(detail.diffs, detail.build.reviewStatus).length
  return decided > 0 && decided < all ? `${decided} of ${all} decided` : String(all)
}

/** What the grid doesn't show: the others, and what it was compared with. */
function restText(r: Review.Request): string {
  const parts = [
    changeSummary(r.changes).join(', ') || 'No changes',
    r.changes.failed > 0 ? `${r.changes.failed} couldn't be read` : '',
    `${r.changes.unchanged} the same`,
    r.flakyChanges > 0 ? `${r.flakyChanges} known to be flaky` : '',
  ].filter(Boolean)
  const { baseline } = r
  const against = baseline
    ? `Compared with build #${baseline.number}${baseline.branch ? ` on ${baseline.branch}` : ''}.`
    : 'There was no baseline to compare with.'
  return `${parts.join(', ')}. ${isProcessing(r.build) ? '' : against}`.trim()
}

function Facts({
  request: r,
  detail,
}: {
  request: Review.Request
  detail: Build.Detail | undefined
}) {
  const now = useNow()
  const stays = useStays()
  const events = useQuery({
    ...activityQuery(r.workspace.slug, r.project.slug, r.build.number),
    enabled: stays,
  }).data?.events
  const due = dueFact(r, detail?.reviewTarget.hours ?? null, now)
  const merge = mergeFact(r)
  const asker = r.requestedBy?.name ?? r.requestedByName
  return (
    <div className={styles.facts}>
      <Fact title={isAwaited(r, r.build) ? 'Due' : 'Decision'}>
        <b className={due.late ? styles.late : undefined}>{due.text}</b>
        <span className={styles.quiet}>
          {due.at ? (
            <>
              {due.at.label} <RelativeTime iso={due.at.iso} />
            </>
          ) : (
            due.detail
          )}
        </span>
      </Fact>
      <Fact title="Reviewers">
        {reviewerLines(r, events ?? [], detail).map((line) => (
          <span key={line.person.id} className={styles.person}>
            <Avatar type="user" {...line.person} size={20} />
            {line.person.name}
            <span className={styles.quiet}>{line.state}</span>
          </span>
        ))}
        <span className={styles.quiet}>
          {asker ? `Asked by ${asker}` : 'Asked by a review rule'}{' '}
          <RelativeTime iso={r.createdAt} />
        </span>
      </Fact>
      <Fact title="Merge">
        <span className={styles.person}>
          <StatusIcon status={merge.status} size={16} decorative />
          <b>{merge.text}</b>
        </span>
        <span className={styles.quiet}>{merge.detail}</span>
      </Fact>
    </div>
  )
}

function Fact({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.fact}>
      <h3 className={styles.factTitle}>{title}</h3>
      {children}
    </section>
  )
}

function Shots({
  request: r,
  detail,
  onOpen,
}: {
  request: Review.Request
  detail: Build.Detail
  onOpen: () => void
}) {
  const clientLink = useClientLink()
  const all = changedShots(detail.diffs)
  const shots = all.slice(0, SHOTS)
  const more = clientLink(reviewLink(r))
  if (shots.length === 0) return null
  return (
    <>
      <ChangedShots
        detail={detail}
        shots={shots}
        label="Changed screenshots"
        columns={2}
        footprints
        linkTo={(shot) => reviewLink(r, shot)}
        onOpen={onOpen}
      />
      {all.length > shots.length ? (
        <span>
          <Button
            variant="ghost"
            href={more.href}
            onClick={(event) => {
              onOpen()
              more.onClick(event)
            }}
          >
            {all.length - shots.length} more in this build
          </Button>
        </span>
      ) : null}
    </>
  )
}

/** Where the largest changes are, from the list's own answer: what there is without the pictures. */
function Previews({ request: r }: { request: Review.Request }) {
  const previews = r.build.preview ?? []
  if (previews.length === 0) return null
  return (
    <ul className={styles.previews} aria-label="Changed screenshots">
      {previews.map((p) => (
        <li key={p.name}>
          <Footprint status={p.status} footprint={p.footprint} size="md" />
          {p.name}
        </li>
      ))}
    </ul>
  )
}

/** The last two things people said about the build. */
function LatestComments({ request: r }: { request: Review.Request }) {
  const stays = useStays()
  const query = useQuery({
    ...commentsQuery(r.workspace.slug, r.project.slug, r.build.number),
    enabled: stays,
  })
  const latest = (query.data?.comments ?? [])
    .filter((c) => c.parentId === null && c.deletedAt === null)
    .slice(-2)
  if (query.isError)
    return (
      <QueuePartError onRetry={() => void query.refetch()}>
        The comments couldn't be loaded.
      </QueuePartError>
    )
  if (latest.length === 0) return null
  return (
    <section className={styles.section} aria-labelledby={`comments-${r.id}`}>
      <h3 id={`comments-${r.id}`} className={styles.sectionTitle}>
        Latest comments
      </h3>
      <div className={styles.comments}>
        {latest.map((c) => {
          const name = c.author?.name ?? c.authorName ?? 'Someone who left'
          return (
            <QueueQuote
              key={c.id}
              lead={
                <Avatar
                  type="user"
                  id={c.author?.id ?? 'left-member'}
                  name={name}
                  image={c.author?.image ?? null}
                  size={24}
                />
              }
              who={
                <>
                  <b>{name}</b>
                  {c.snapshotName ? ` on ${c.snapshotName}` : ''}{' '}
                  <span className={styles.quiet}>
                    <RelativeTime iso={c.createdAt} />
                  </span>
                </>
              }
            >
              {c.body}
            </QueueQuote>
          )
        })}
      </div>
    </section>
  )
}
