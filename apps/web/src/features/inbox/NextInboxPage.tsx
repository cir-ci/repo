import type { Inbox } from '@circi/api'
import {
  AlarmClockIcon,
  Avatar,
  Badge,
  BellIcon,
  Button,
  EmptyState,
  IconButton,
  InboxIcon,
  Kbd,
  Menu,
  NoResults,
  RowMenuIcon,
  StatusChip,
  StatusIcon,
  TextArea,
  Tooltip,
  TrashIcon,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { type ReactNode, useEffect, useRef } from 'react'

import {
  KeyHint,
  QueueArticle,
  QueueBar,
  QueueBarSpace,
  QueueCallout,
  QueueHead,
  QueueLoading,
  QueuePartError,
  QueueQuote,
  useOpenList,
} from '#app/next/QueueParts.tsx'
import { commentsQuery, useMentionMembers } from '#features/builds/api/discussion.ts'
import { buildQuery } from '#features/builds/api/index.ts'
import { undecidedNames } from '#features/builds/review-model.ts'
import { InstallBanner } from '#features/pwa/InstallBanner.tsx'
import { buildStatus, overdueLabel } from '#features/reviews/api.ts'
import { ChangedShots, changedShots } from '#features/reviews/ChangedShots.tsx'
import { spanText } from '#features/reviews/review-facts.ts'
import { FailedBuild } from '#features/triage/FailedBuild.tsx'
import { useDocumentTitle } from '#lib/document-title.ts'
import { findIn } from '#lib/find.ts'
import { MentionText } from '#lib/MentionText.tsx'
import { PageHeading } from '#lib/PageHeading.tsx'
import { QueryBoundary } from '#lib/QueryBoundary.tsx'
import { RelativeTime, useNow } from '#lib/RelativeTime.tsx'
import { useShortcutHandlers } from '#lib/shortcuts.ts'
import type { SnoozeChoice } from '#lib/snooze.ts'
import { SnoozeMenu } from '#lib/SnoozeMenu.tsx'
import { useSelectionStore } from '#lib/stores/selection-store.ts'
import { toast } from '#lib/toast.ts'
import { useActionTarget } from '#lib/use-action-target.ts'
import { useClientLink } from '#lib/use-client-link.ts'
import { useQueuePane } from '#lib/use-queue-pane.ts'
import { useStays } from '#lib/use-stays.ts'

import {
  awaitsYourReview,
  inboxQuery,
  notificationGlyph,
  notificationNote,
  notificationText,
  reconnectTarget,
  replyTarget,
  systemText,
  useReplyToMention,
} from './api.ts'
import { notificationFields, notificationHeading } from './drawer-lines.ts'
import { targetOf } from './next-target.ts'
import { useReplyStore } from './reply-store.ts'
import { useAskingInboxActions } from './use-asking-inbox-actions.tsx'
import type { useInboxActions } from './use-inbox-actions.ts'

import styles from './NextInboxPage.module.css'

/** How long a notification is on screen before it counts as read. */
export const READ_MS = 500
/** Changed screenshots shown of the build it is about. */
const SHOTS = 3

/**
 * The Inbox of the next design: the drawer is the list, the page is the notification that is
 * selected there, with what it is about and what to do with it.
 */
export default function NextInboxPage() {
  useDocumentTitle('Inbox')
  const { tab, q = '' } = useSearch({ from: '/inbox' })
  const navigate = useNavigate()
  const list = useOpenList()
  const query = useQuery(inboxQuery(tab))
  const everything = query.data?.items ?? []
  const items = findIn(everything, q, notificationFields)
  const queue = useQueuePane({
    items,
    getId: (i) => i.id,
    scope: JSON.stringify([tab, q]),
    onOpen: (item) => actions.open(item),
    waitsForChoice: list.phone,
  })
  const { selected, act, leave } = queue
  const actions = useAskingInboxActions({ tab, leave, linkOf: (item) => targetOf(item)?.link })
  const snoozing = useActionTarget(items, (i) => i.id)
  const snoozedTab = tab === 'snoozed'
  useReadWhenSeen(selected, actions.markRead)

  const canApprove = selected !== undefined && awaitsYourReview(selected)

  useShortcutHandlers({
    toggleRead: () => act(actions.toggleRead),
    snooze: () => act(snoozedTab ? actions.unsnooze : snoozing.openFor),
    remove: () => act(actions.remove),
    approveAll: () => {
      if (!canApprove) return false
      act(actions.approve)
      return undefined
    },
  })

  // The list from the cache may be older than the link: gone only once the server has said so.
  const settled = query.isFetchedAfterMount || !query.isFetching
  const gone = queue.awaiting && settled
  const openList = (
    <Button variant="primary" onClick={list.openList}>
      Open the list
    </Button>
  )
  const nothing = () => {
    if (gone && (items.length > 0 || !q))
      return (
        <EmptyState
          icon={<InboxIcon />}
          title="That notification isn't here"
          {...(items.length > 0
            ? {
                action: list.phone ? (
                  openList
                ) : (
                  <Button onClick={() => queue.choose(undefined)}>
                    Go to the first notification
                  </Button>
                ),
              }
            : {})}
        >
          {q
            ? `It was deleted, is in another tab, or doesn't match "${q}".`
            : 'It was deleted, or it is in another tab.'}
        </EmptyState>
      )
    if (everything.length > 0 && items.length === 0)
      return (
        <NoResults
          noun="notification"
          query={q}
          onClear={() => void navigate({ to: '/inbox', search: { tab }, replace: true })}
        />
      )
    if (queue.awaiting && !settled) return <QueueLoading label="Loading the notification" />
    if (items.length > 0)
      return (
        <EmptyState
          icon={<InboxIcon />}
          title="Choose a notification"
          {...(list.phone ? { action: openList } : {})}
        >
          {query.data?.unread ? `${query.data.unread} unread in your inbox.` : null}
        </EmptyState>
      )
    // The number on the rail counts these too: don't say that there is nothing.
    const unread = query.data?.unread ?? 0
    if (tab === 'for-you' && unread > 0)
      return (
        <EmptyState
          icon={<InboxIcon />}
          title="Nothing for you"
          action={
            <Button onClick={() => void navigate({ to: '/inbox', search: { tab: 'everything' } })}>
              Show everything
            </Button>
          }
        >
          {unread} unread in Everything.
        </EmptyState>
      )
    return (
      <EmptyState icon={EMPTY[tab].icon} title={EMPTY[tab].title}>
        {EMPTY[tab].text}
      </EmptyState>
    )
  }

  return (
    <>
      <PageHeading
        {...(selected
          ? { crumbs: [{ label: 'Inbox', link: { to: '/inbox', search: { tab } } }] }
          : {})}
        title={selected ? notificationHeading(selected) : 'Inbox'}
        actions={
          selected && !list.phone ? (
            <span className={styles.when}>
              <RelativeTime iso={selected.createdAt} />
            </span>
          ) : undefined
        }
      />
      <InstallBanner />
      <QueryBoundary query={query} announce="Loading your inbox" rows={6}>
        {() =>
          selected ? (
            <>
              <Actions
                item={selected}
                phone={list.phone}
                snoozedTab={snoozedTab}
                snoozeOpen={snoozing.target === selected}
                onSnoozeOpenChange={(open) =>
                  open ? snoozing.openFor(selected) : snoozing.close()
                }
                actions={actions}
              />
              <Notification key={selected.id} item={selected} />
            </>
          ) : (
            nothing()
          )
        }
      </QueryBoundary>
      {actions.question}
    </>
  )
}

const EMPTY: Record<Inbox.Tab, { icon: ReactNode; title: string; text: string }> = {
  'for-you': {
    icon: <InboxIcon />,
    title: "You're caught up",
    text: 'New review requests, mentions and decisions land here.',
  },
  everything: {
    icon: <InboxIcon />,
    title: 'Nothing here yet',
    text: 'Every notification you get appears here.',
  },
  snoozed: {
    icon: <AlarmClockIcon />,
    title: 'Nothing is snoozed',
    text: 'Snoozed notifications wait here until they come back.',
  },
}

/**
 * A notification on screen is read: at once when it was pressed in the drawer, otherwise once it has
 * stayed for a moment (J runs past many). Once for each: one marked unread again stays unread.
 */
function useReadWhenSeen(item: Inbox.Item | undefined, markRead: (item: Inbox.Item) => void) {
  const seen = useRef<string | undefined>(undefined)
  const latest = useRef(markRead)
  useEffect(() => {
    latest.current = markRead
  })
  const opening = useSelectionStore((s) => s.opening)
  const id = item?.id
  const pressed = opening !== undefined && opening === id
  useEffect(() => {
    if (!item || seen.current === item.id) return undefined
    const read = () => {
      seen.current = item.id
      latest.current(item)
    }
    if (pressed) {
      useSelectionStore.getState().setOpening(undefined)
      read()
      return undefined
    }
    const timer = setTimeout(read, READ_MS)
    return () => clearTimeout(timer)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once for each notification, not for each change of it
  }, [id, pressed])
}

/** The screenshots Approve decides on: without the ones that have a decision, once the build is here. */
function useUndecided({ workspace, project, build, changes }: Inbox.Item): number {
  const detail = useQuery({
    ...buildQuery(workspace?.slug ?? '', project?.slug ?? '', build?.number ?? 0),
    enabled: false,
  }).data
  if (detail) return undecidedNames(detail.diffs, detail.build.reviewStatus).length
  return changes ? changes.changed + changes.added + changes.removed : 0
}

function Actions({
  item,
  phone,
  snoozedTab,
  snoozeOpen,
  onSnoozeOpenChange,
  actions,
}: {
  item: Inbox.Item
  phone: boolean
  snoozedTab: boolean
  snoozeOpen: boolean
  onSnoozeOpenChange: (open: boolean) => void
  actions: useInboxActions.Result
}) {
  const clientLink = useClientLink()
  const target = targetOf(item)
  const link = target && clientLink(target.link)
  const reconnect = reconnectTarget(item)
  const reconnectLink = reconnect && clientLink(reconnect)
  const count = useUndecided(item)
  const read = item.readAt ? 'Mark unread' : 'Mark read'
  const others: Menu.Entry[] = [
    { label: read, onSelect: () => actions.toggleRead(item) },
    { label: 'Delete', tone: 'danger', onSelect: () => actions.remove(item) },
  ]
  const more = (
    <IconButton label="More actions">
      <RowMenuIcon />
    </IconButton>
  )
  const snoozeMenu = {
    allowNextPush: false,
    open: snoozeOpen,
    onOpenChange: onSnoozeOpenChange,
    onSnooze: (choice: SnoozeChoice) => actions.snooze(item, choice),
  }
  return (
    <QueueBar id={item.id} label="Notification actions">
      {link ? (
        <Button
          href={link.href}
          onClick={(event) => {
            actions.markRead(item)
            link.onClick(event)
          }}
        >
          {target.label}
          <KeyHint narrow>
            <Kbd>↵</Kbd>
          </KeyHint>
        </Button>
      ) : null}
      {reconnectLink ? (
        <Button
          variant="primary"
          href={reconnectLink.href}
          onClick={(event) => {
            actions.markRead(item)
            reconnectLink.onClick(event)
          }}
        >
          Reconnect
        </Button>
      ) : null}
      {awaitsYourReview(item) ? (
        <Button variant="primary" aria-keyshortcuts="shift+a" onClick={() => actions.approve(item)}>
          {count > 1 ? `Approve all ${count}` : count === 1 ? 'Approve' : 'Approve build'}
          <KeyHint narrow>
            <Kbd>⇧A</Kbd>
          </KeyHint>
        </Button>
      ) : null}
      <QueueBarSpace />
      {phone ? (
        // One line: what the buttons of a wider bar do.
        snoozedTab ? (
          <Menu
            trigger={more}
            items={[{ label: 'Unsnooze', onSelect: () => actions.unsnooze(item) }, ...others]}
          />
        ) : (
          <SnoozeMenu {...snoozeMenu} trigger={more} more={others} />
        )
      ) : (
        <>
          {snoozedTab ? (
            <Button variant="ghost" aria-keyshortcuts="h" onClick={() => actions.unsnooze(item)}>
              Unsnooze
              <KeyHint>
                <Kbd>H</Kbd>
              </KeyHint>
            </Button>
          ) : (
            <SnoozeMenu
              {...snoozeMenu}
              trigger={
                <Button variant="ghost" aria-keyshortcuts="h">
                  Snooze
                  <KeyHint>
                    <Kbd>H</Kbd>
                  </KeyHint>
                </Button>
              }
            />
          )}
          <Button variant="ghost" aria-keyshortcuts="u" onClick={() => actions.toggleRead(item)}>
            {read}
            <KeyHint>
              <Kbd>U</Kbd>
            </KeyHint>
          </Button>
          <Tooltip content="Delete" side="bottom">
            <IconButton
              label="Delete"
              aria-keyshortcuts="Backspace"
              onClick={() => actions.remove(item)}
            >
              <TrashIcon />
            </IconButton>
          </Tooltip>
        </>
      )}
    </QueueBar>
  )
}

/** "Due in 2 days", counted as Reviews and the build's header count it. */
function DueIn({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={new Date(iso).toLocaleString()}>
      Due in {spanText(Date.parse(iso) - useNow())}
    </time>
  )
}

/** What happened, in full: who, about which build, what they wrote, and the screenshots it changed. */
function Notification({ item }: { item: Inbox.Item }) {
  const { build } = item
  const note = item.build?.status === 'error' ? undefined : notificationNote(item)
  const system = systemText(item)
  const glyph = notificationGlyph(item.kind)
  const overdue = item.request ? overdueLabel(item.request.overdueByMs) : undefined
  const state = build ? buildStatus(build) : undefined
  return (
    <QueueArticle id={item.id}>
      <QueueHead
        id={item.id}
        lead={
          item.actor ? (
            <Avatar type="user" {...item.actor} size={28} />
          ) : (
            <span className={styles.system} aria-hidden="true">
              <BellIcon size={16} />
            </span>
          )
        }
        title={notificationHeading(item)}
        status={state ? <StatusChip status={state.status}>{state.label}</StatusChip> : null}
      >
        {build || item.project ? (
          <span className={styles.about}>
            {item.project ? <span>{item.project.name}</span> : null}
            {build ? (
              <span className={styles.mono}>{build.branch ?? build.commitSha.slice(0, 7)}</span>
            ) : null}
            {build?.prNumber ? <span>PR #{build.prNumber}</span> : null}
            {build && build.name !== 'default' ? <span>{build.name}</span> : null}
            {item.alsoInReviews ? <Badge shape="tag">Also in Reviews</Badge> : null}
          </span>
        ) : (
          item.workspace?.name
        )}
      </QueueHead>

      {/* Without a build the title has already said it. */}
      {build && item.kind !== 'mentioned' ? (
        <p className={styles.what}>
          {glyph ? <StatusIcon status={glyph} size={16} decorative /> : null}
          <span>
            {notificationText(item).title}
            {item.request?.dueAt ? (
              <span className={overdue ? styles.late : styles.quiet}>
                {' '}
                {overdue ? (
                  <>
                    {overdue}, it was due <RelativeTime iso={item.request.dueAt} />
                  </>
                ) : (
                  <DueIn iso={item.request.dueAt} />
                )}
              </span>
            ) : null}
          </span>
        </p>
      ) : null}

      {item.kind === 'mentioned' ? (
        <Mention item={item} />
      ) : note && item.actor ? (
        <QueueQuote
          lead={<Avatar type="user" {...item.actor} size={24} />}
          who={<b>{item.actor.name}</b>}
        >
          {note}
        </QueueQuote>
      ) : note || system ? (
        <QueueCallout lead={<StatusIcon status={glyph ?? 'failed'} size={16} decorative />}>
          {note ? <b>{note}</b> : null}
          {note && system ? <br /> : null}
          {system}
        </QueueCallout>
      ) : null}

      {build && item.workspace && item.project ? (
        <AboutBuild
          item={item}
          workspace={item.workspace.slug}
          project={item.project.slug}
          number={build.number}
        />
      ) : null}
    </QueueArticle>
  )
}

/** The build's largest changes (a mention's own screenshot first), or how to fix it when it failed. */
function AboutBuild({
  item,
  workspace,
  project,
  number,
}: {
  item: Inbox.Item
  workspace: string
  project: string
  number: number
}) {
  const stays = useStays()
  const query = useQuery({ ...buildQuery(workspace, project, number), enabled: stays })
  const comment = useMentionedComment(item)
  const expected = item.changes
    ? item.changes.changed + item.changes.added + item.changes.removed
    : 0
  if (!query.data) {
    if (query.isError && expected > 0)
      return (
        <QueuePartError onRetry={() => void query.refetch()}>
          The changed screenshots couldn't be loaded.
        </QueuePartError>
      )
    return expected > 0 && !query.isError ? (
      <QueueLoading label="Loading the changed screenshots" />
    ) : null
  }
  const { build, diffs } = query.data
  if (build.status === 'error')
    return (
      <>
        {build.errorMessage ? (
          <QueueCallout lead={<StatusIcon status="failed" size={16} decorative />}>
            {build.errorMessage}
          </QueueCallout>
        ) : null}
        <FailedBuild
          error={build.errorMessage}
          commitSha={build.commitSha}
          branch={build.branch}
          author={build.author?.name ?? build.author?.login}
          canRerun={build.canRerun ?? false}
        />
      </>
    )
  const all = changedShots(diffs, comment?.snapshotName ?? undefined)
  const shots = all.slice(0, SHOTS)
  const rest = [
    all.length > shots.length ? `${all.length - shots.length} more in this build` : '',
    build.counts.unchanged > 0 ? `${build.counts.unchanged} the same` : '',
    build.counts.failed > 0 ? `${build.counts.failed} couldn't be read` : '',
  ].filter(Boolean)
  return (
    <section className={styles.shots} aria-label="Screenshots">
      {shots.length > 0 ? (
        <ChangedShots
          detail={query.data}
          shots={shots}
          label="Changed screenshots"
          columns={1}
          linkTo={(shot) => ({
            to: '/$workspace/$project/builds/$number',
            params: { workspace, project, number: String(number) },
            search: { shot },
          })}
        />
      ) : null}
      {rest.length > 0 ? <p className={styles.quiet}>{rest.join(', ')}</p> : null}
    </section>
  )
}

/** The comment a mention is about, with the screenshot it is on; undefined until it is known. */
function useMentionedComment(item: Inbox.Item) {
  const id = replyTarget(item)
  const stays = useStays()
  const query = useQuery({
    ...commentsQuery(item.workspace?.slug ?? '', item.project?.slug ?? '', item.build?.number ?? 0),
    enabled: stays && id !== undefined && Boolean(item.workspace && item.project && item.build),
  })
  return query.data?.comments.find((c) => c.id === id && !c.deletedAt)
}

/** What they wrote (the notice has only its start; the thread has all of it), and a field to answer. */
function Mention({ item }: { item: Inbox.Item }) {
  const comment = useMentionedComment(item)
  const body = comment?.body ?? notificationNote(item)
  const name = item.actor?.name ?? comment?.authorName ?? 'Someone'
  const members = useMentionMembers(item.workspace?.slug ?? '', item.project?.slug ?? '')
  return (
    <>
      <QueueQuote
        lead={item.actor ? <Avatar type="user" {...item.actor} size={24} /> : null}
        who={
          <>
            <b>{name}</b>
            {comment?.snapshotName ? ` on ${comment.snapshotName}` : ' mentioned you'}{' '}
            <span className={styles.quiet}>
              <RelativeTime iso={item.createdAt} />
            </span>
          </>
        }
      >
        {body ? <MentionText body={body} members={members} mentionClass={styles.mention} /> : null}
      </QueueQuote>
      {replyTarget(item) ? <Reply item={item} name={name} /> : null}
    </>
  )
}

function Reply({ item, name }: { item: Inbox.Item; name: string }) {
  const reply = useReplyToMention()
  const body = useReplyStore((s) => s.drafts[item.id] ?? '')
  const sending = useReplyStore((s) => s.sending.has(item.id))
  const setDraft = useReplyStore((s) => s.setDraft)
  const start = useReplyStore((s) => s.start)
  const finish = useReplyStore((s) => s.finish)
  const send = () => {
    const trimmed = body.trim()
    if (!trimmed || sending) return
    start(item.id)
    // A promise, not `mutate`'s callbacks: those don't run once another notification is on screen.
    reply.mutateAsync({ item, body: trimmed }).then(
      () => {
        finish(item.id, trimmed)
        toast(`Reply sent to ${name}`)
      },
      () => finish(item.id),
    )
  }
  return (
    <form
      className={styles.reply}
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
    >
      <TextArea
        label="Reply"
        hideLabel
        rows={3}
        value={body}
        placeholder={`Reply to ${name}`}
        error={reply.error?.message}
        aria-keyshortcuts="Meta+Enter Control+Enter"
        onChange={(event) => setDraft(item.id, event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return
          event.preventDefault()
          send()
        }}
      />
      <Button type="submit" loading={sending} disabled={!body.trim()}>
        Reply
        <KeyHint narrow>
          <Kbd>⌘↵</Kbd>
        </KeyHint>
      </Button>
    </form>
  )
}
