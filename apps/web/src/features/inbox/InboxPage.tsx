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
import { useNavigate, useSearch } from '@tanstack/react-router'
import { lazy, type ReactNode, Suspense, useState } from 'react'

import { InstallBanner } from '#features/pwa/InstallBanner.tsx'
import { DetailSheet } from '#lib/DetailSheet.tsx'
import { useDocumentTitle } from '#lib/document-title.ts'
import { findIn, useFindParam } from '#lib/find.ts'
import { FindField } from '#lib/FindField.tsx'
import { PageHeading } from '#lib/PageHeading.tsx'
import { PaneHandle, paneVars } from '#lib/PaneHandle.tsx'
import { QueryBoundary } from '#lib/QueryBoundary.tsx'
import { Age } from '#lib/RelativeTime.tsx'
import { useShortcutHandlers } from '#lib/shortcuts.ts'
import { usePaneWidth } from '#lib/stores/pane-store.ts'
import { useActionTarget } from '#lib/use-action-target.ts'
import { usePhone } from '#lib/use-phone.ts'
import { useSelectFromParam } from '#lib/use-select-from-param.ts'
import { useSelectableList } from '#lib/use-selectable-list.ts'

import {
  awaitsYourReview,
  inboxCount,
  inboxFields,
  inboxQuery,
  inboxTabs,
  notificationGlyph,
  notificationText,
  useMarkAllRead,
} from './api.ts'
import { InboxPane } from './InboxPane.tsx'
import { useInboxActions } from './use-inbox-actions.ts'

import styles from './InboxPage.module.css'

const NextInboxPage = lazy(() => import('./NextInboxPage.tsx'))

export function InboxPage() {
  // The next design's drawer is the list, so its page is the notification.
  return useDesign() === 'next' ? (
    <Suspense fallback={null}>
      <NextInboxPage />
    </Suspense>
  ) : (
    <TodayInbox />
  )
}

function TodayInbox() {
  const paneWidth = usePaneWidth('inbox-pane')
  useDocumentTitle('Inbox')
  const { tab } = useSearch({ from: '/inbox' })
  const navigate = useNavigate()
  const query = useQuery(inboxQuery(tab))
  // The Snoozed tab's count shows beside its name on every tab.
  const snoozedQuery = useQuery({ ...inboxQuery('snoozed'), enabled: tab !== 'snoozed' })
  const { data } = query
  const snoozedCount = (tab === 'snoozed' ? data : snoozedQuery.data)?.items.length ?? 0

  // On a phone the selected notification opens as a sheet over the list: the one tapped (it closes
  // itself when that row leaves the list and another is selected).
  const phone = usePhone()
  const [sheetFor, setSheetFor] = useState<string | undefined>(undefined)

  const markAll = useMarkAllRead()

  const [find, setFind] = useFindParam()
  const everything = data?.items ?? []
  const items = findIn(everything, find, inboxFields)
  const snoozedTab = tab === 'snoozed'

  const list = useSelectableList({
    items,
    getId: (i) => i.id,
    onOpen: (item) => open(item),
    peekable: false,
    scope: JSON.stringify([tab, find]),
  })
  const { selected, choose, act, listRef, rowProps, leave } = list
  const snoozing = useActionTarget(items, (i) => i.id)

  const actions = useInboxActions({ tab, leave })
  const { markRead, open, toggleRead } = actions
  /** Shows its details: beside the list, on a phone in the sheet. */
  const show = (item: Inbox.Item) => {
    setSheetFor(item.id)
    markRead(item)
  }

  const canApprove = selected !== undefined && awaitsYourReview(selected)
  useShortcutHandlers({
    toggleRead: () => act(toggleRead),
    snooze: () => {
      if (!snoozedTab) act(snoozing.openFor)
    },
    remove: () => act(actions.remove),
    approveAll: () => {
      if (!canApprove) return false
      act(actions.approve)
      return undefined
    },
  })

  useSelectFromParam(choose)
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
        onRemove={actions.remove}
        onSnooze={actions.snooze}
        onUnsnooze={actions.unsnooze}
        onOpen={markRead}
        onApprove={actions.approve}
        bare={bare}
      />
    ) : null
  const failed = actions.error ?? markAll.error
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
                            <ContextMenu items={actions.menu(item)}>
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
