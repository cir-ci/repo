import type { Inbox } from '@circi/api'
import {
  AlarmClockIcon,
  Avatar,
  Button,
  ContextMenu,
  EmptyState,
  InboxIcon,
  ListRow,
  NoResults,
  StatusIcon,
  Text,
  useDesign,
  visuallyHidden,
  TabList,
  BellIcon,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useRouter, useSearch } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'

import { InstallBanner } from '#features/pwa/InstallBanner.tsx'
import { DetailSheet } from '#lib/DetailSheet.tsx'
import { useDocumentTitle } from '#lib/document-title.ts'
import { findIn, useFindParam } from '#lib/find.ts'
import { FindField } from '#lib/FindField.tsx'
import { PageHeading } from '#lib/PageHeading.tsx'
import { PaneHandle, paneVars } from '#lib/PaneHandle.tsx'
import { QueryBoundary } from '#lib/QueryBoundary.tsx'
import { Age } from '#lib/RelativeTime.tsx'
import {
  copyLinkItem,
  menuEntries,
  openInNewTabItem,
  separator,
  snoozeItems,
} from '#lib/row-menu.ts'
import { useShortcutHandlers } from '#lib/shortcuts.ts'
import type { SnoozeChoice } from '#lib/snooze.ts'
import { usePaneWidth } from '#lib/stores/pane-store.ts'
import { useActionTarget } from '#lib/use-action-target.ts'
import { usePhone } from '#lib/use-phone.ts'
import { useSelectFromParam } from '#lib/use-select-from-param.ts'
import { useSelectableList } from '#lib/use-selectable-list.ts'
import { useOpening, useSelectionInAddress } from '#lib/use-selection-in-address.ts'

import {
  awaitsYourReview,
  inboxCount,
  inboxFields,
  inboxQuery,
  inboxTabs,
  notificationGlyph,
  notificationTarget,
  notificationText,
  useApproveBuild,
  useMarkAllRead,
  useRemoveNotification,
  useSetRead,
  useSnoozeNotification,
  useUnsnoozeNotification,
} from './api.ts'
import { InboxPane } from './InboxPane.tsx'

import styles from './InboxPage.module.css'

export function InboxPage() {
  const paneWidth = usePaneWidth('inbox-pane')
  const nextDesign = useDesign() === 'next'
  useDocumentTitle('Inbox')
  const { tab } = useSearch({ from: '/inbox' })
  const navigate = useNavigate()
  const router = useRouter()
  const query = useQuery(inboxQuery(tab))
  // The Snoozed tab's count shows beside its name on every tab.
  const snoozedQuery = useQuery({ ...inboxQuery('snoozed'), enabled: tab !== 'snoozed' })
  const { data } = query
  const snoozedCount = (tab === 'snoozed' ? data : snoozedQuery.data)?.items.length ?? 0

  // On a phone the selected notification opens as a sheet over the list: the one tapped (it closes
  // itself when that row leaves the list and another is selected).
  const phone = usePhone()
  const [sheetFor, setSheetFor] = useState<string | undefined>(undefined)

  const setRead = useSetRead()
  const snooze = useSnoozeNotification()
  const unsnooze = useUnsnoozeNotification()
  const remove = useRemoveNotification()
  const markAll = useMarkAllRead()
  const approve = useApproveBuild()

  const [find, setFind] = useFindParam()
  const everything = data?.items ?? []
  const items = findIn(everything, find, inboxFields)
  const snoozedTab = tab === 'snoozed'

  const markRead = (item: Inbox.Item) => {
    if (!item.readAt) void setRead.run({ id: item.id, read: true, quiet: true })
  }
  /** Shows its details: beside the list, on a phone in the sheet. */
  const show = (item: Inbox.Item) => {
    setSheetFor(item.id)
    markRead(item)
  }
  const open = (item: Inbox.Item) => {
    markRead(item)
    const target = notificationTarget(item)
    if (target) void navigate(target)
  }

  const list = useSelectableList({
    items,
    getId: (i) => i.id,
    onOpen: open,
    peekable: false,
    startsEmpty: nextDesign,
    scope: JSON.stringify([tab, find]),
  })
  const { selected, choose, act, listRef, rowProps, leave } = list
  // A link to a notification that isn't here (someone else's, a deleted one) selects nothing in the
  // next design (`startsEmpty`), rather than whatever comes first. The list from the cache may be
  // older than the link: gone only once the server has said so.
  const linkGone = nextDesign && list.awaiting && !find.trim() && query.isFetchedAfterMount
  const snoozing = useActionTarget(items, (i) => i.id)

  // Each change acts at once and its toast offers Undo (the server takes it back). One that deals
  // with the notification selects the next in the same step.
  const toggleRead = (item: Inbox.Item) => void setRead.run({ id: item.id, read: !item.readAt })
  const doSnooze = (item: Inbox.Item, choice: SnoozeChoice) => {
    leave(item)
    void snooze.run({ id: item.id, choice })
  }
  const doUnsnooze = (item: Inbox.Item) => {
    leave(item)
    void unsnooze.run(item.id)
  }
  const doRemove = (item: Inbox.Item) => {
    leave(item)
    void remove.run(item.id)
  }
  const doApprove = (item: Inbox.Item) => {
    leave(item)
    void approve.run(item)
  }

  /** A row's right-click menu: what the pane's buttons and keys do, for that notification. */
  const rowMenu = (item: Inbox.Item) => {
    const target = notificationTarget(item)
    const href = target ? router.buildLocation(target).href : undefined
    return menuEntries([
      target && { label: 'Open', onSelect: () => open(item) },
      href !== undefined && openInNewTabItem(href),
      href !== undefined && copyLinkItem(href),
      { label: item.readAt ? 'Mark unread' : 'Mark read', onSelect: () => toggleRead(item) },
      separator,
      ...(snoozedTab
        ? [{ label: 'Unsnooze', onSelect: () => doUnsnooze(item) }]
        : snoozeItems(false, (choice) => doSnooze(item, choice))),
      awaitsYourReview(item) && { label: 'Approve all', onSelect: () => doApprove(item) },
      separator,
      { label: 'Delete', tone: 'danger', onSelect: () => doRemove(item) },
    ])
  }

  const canApprove = selected !== undefined && awaitsYourReview(selected)
  useShortcutHandlers({
    toggleRead: () => act(toggleRead),
    snooze: () => {
      if (!snoozedTab) act(snoozing.openFor)
    },
    remove: () => act(doRemove),
    approveAll: () => {
      if (!canApprove) return false
      act(doApprove)
      return undefined
    },
  })

  useSelectFromParam(choose)
  useSelectionInAddress(selected?.id)
  useOpening('inbox', selected, (i) => i.id, show)
  const pane = (bare: boolean) =>
    selected ? (
      <InboxPane
        // One per notification: a focused button, an open menu and a reply being typed go with it.
        key={selected.id}
        item={selected}
        snoozedTab={snoozedTab}
        snoozeOpen={snoozing.target === selected}
        onSnoozeOpenChange={(opened) => (opened ? snoozing.openFor(selected) : snoozing.close())}
        onToggleRead={toggleRead}
        onRemove={doRemove}
        onSnooze={doSnooze}
        onUnsnooze={doUnsnooze}
        onOpen={markRead}
        onApprove={doApprove}
        bare={bare}
      />
    ) : null
  const failed = [setRead, snooze, unsnooze, remove, markAll, approve].find((m) => m.error)?.error
  const unread = data?.unread ?? 0

  return (
    <>
      <PageHeading
        title="Inbox"
        find={
          <FindField
            noun="notifications"
            value={find}
            onChange={setFind}
            disabled={find === '' && (data?.items.length ?? 0) === 0}
          />
        }
        actions={
          <>
            <Button
              size="sm"
              disabled={unread === 0}
              loading={markAll.pending}
              onClick={() => void markAll.run(undefined)}
            >
              Mark all read
            </Button>
          </>
        }
      />
      <div className={styles.page}>
        <InstallBanner />
        <TabList
          label="Inbox"
          tabs={inboxTabs(snoozedCount)}
          value={tab}
          onChange={(next) => {
            choose(undefined)
            void navigate({
              to: '/inbox',
              search: { tab: next, ...(find.trim() ? { q: find.trim() } : {}) },
              replace: true,
            })
          }}
        >
          <QueryBoundary query={query} announce="Loading your inbox" rows={4}>
            {() => (
              <div
                className={styles.split}
                style={paneVars({ '--circi-pane-width': ['inbox-pane', paneWidth] })}
              >
                <div className={styles.listColumn}>
                  {linkGone ? (
                    <span role="status" className={styles.count}>
                      That notification isn't here.
                    </span>
                  ) : null}
                  {everything.length > 0 && items.length === 0 ? (
                    <NoResults noun="notification" query={find} onClear={() => setFind('')} />
                  ) : items.length === 0 ? (
                    <EmptyState
                      icon={EMPTY[tab].icon}
                      tone={tab === 'for-you' ? 'success' : 'neutral'}
                      size="page"
                      title={EMPTY[tab].title}
                    >
                      {EMPTY[tab].text}
                    </EmptyState>
                  ) : (
                    <>
                      <span role="status" className={styles.count}>
                        {inboxCount(
                          items,
                          tab !== 'snoozed' && !find.trim() ? data?.unread : undefined,
                        )}
                      </span>
                      {failed ? (
                        <Text tone="failed" role="alert">
                          {failed.message}
                        </Text>
                      ) : null}
                      <ul
                        aria-label={inboxTabs(0).find((t) => t.value === tab)?.label ?? 'Inbox'}
                        className={styles.list}
                        ref={listRef}
                      >
                        {items.map((item) => (
                          <li
                            key={item.id}
                            {...rowProps(item.id)}
                            // Enter on a row opens it (a click only selects). The focus may have
                            // been handed to the selected one, so that goes through `act`.
                            onKeyDown={(event) => {
                              if (event.key !== 'Enter' || event.repeat) return
                              event.preventDefault()
                              if (item.id === selected?.id) act(open)
                              else open(item)
                            }}
                          >
                            <ContextMenu items={rowMenu(item)}>
                              <Row
                                item={item}
                                selected={item.id === selected?.id}
                                onSelect={() => {
                                  choose(item.id)
                                  show(item)
                                }}
                              />
                            </ContextMenu>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
                {/* The pane only while something is selected: otherwise the list has the width. A phone
                    has no room beside the list: the pane is a sheet over it. */}
                {selected && !phone ? (
                  <>
                    <PaneHandle
                      pane="inbox-pane"
                      edge="start"
                      cssVar="--circi-pane-width"
                      at="calc(100% - var(--circi-pane-width) - 8px)"
                    />
                    <div className={styles.paneColumn}>{pane(false)}</div>
                  </>
                ) : null}
                {phone ? (
                  <DetailSheet
                    open={selected !== undefined && sheetFor === selected.id}
                    onClose={() => setSheetFor(undefined)}
                    label="Notification"
                  >
                    {selected ? pane(true) : null}
                  </DetailSheet>
                ) : null}
              </div>
            )}
          </QueryBoundary>
        </TabList>
      </div>
    </>
  )
}

const EMPTY: Record<Inbox.Tab, { icon?: ReactNode; title: string; text: string }> = {
  'for-you': {
    title: "You're all caught up",
    text: 'Notifications about requests, mentions and decisions appear here.',
  },
  everything: {
    icon: <InboxIcon />,
    title: 'Nothing here yet',
    text: 'Every notification you get appears here.',
  },
  snoozed: {
    icon: <AlarmClockIcon />,
    title: 'Nothing snoozed',
    text: 'Notifications you put off wait here until they wake.',
  },
}

/** One notification: unread dot, the actor's avatar (or the system's) with the kind's glyph, the words. */
function Row({
  item,
  selected,
  onSelect,
}: {
  item: Inbox.Item
  selected: boolean
  onSelect: () => void
}) {
  const { title, detail } = notificationText(item)
  const glyph = notificationGlyph(item.kind)
  return (
    <ListRow
      density="two-line"
      selected={selected}
      onClick={onSelect}
      leading={
        <span className={styles.lead}>
          {item.readAt ? (
            <span className={styles.read} />
          ) : (
            <span className={styles.unread} aria-hidden="true" />
          )}
          <span className={styles.who}>
            {item.actor ? (
              <Avatar type="user" {...item.actor} size={28} />
            ) : (
              <span className={styles.system} aria-hidden="true">
                <BellIcon size={16} />
              </span>
            )}
            {glyph ? (
              <span className={styles.event} aria-hidden="true">
                <StatusIcon status={glyph} size={12} decorative />
              </span>
            ) : null}
          </span>
        </span>
      }
      trailing={
        <span className={styles.trailing}>
          <Text variant="small" tone="secondary">
            <Age iso={item.createdAt} />
          </Text>
        </span>
      }
      title={
        <span {...(item.readAt ? { 'data-read': '' } : {})} className={styles.rowTitle}>
          {item.readAt ? null : <span style={visuallyHidden}>Unread. </span>}
          <span>{title}</span>
        </span>
      }
      subtitle={
        <span className={styles.rowMeta}>
          {detail ? <span>{detail}</span> : null}
          {item.project ? <span>{item.project.name}</span> : null}
          {item.build ? <span className={styles.buildNumber}>#{item.build.number}</span> : null}
        </span>
      }
    />
  )
}
