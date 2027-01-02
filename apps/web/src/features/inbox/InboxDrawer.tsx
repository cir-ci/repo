import type { Inbox } from '@circi/api'
import {
  Avatar,
  BellIcon,
  CheckCheckIcon,
  IconButton,
  SegmentedControl,
  StatusIcon,
  Tooltip,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { useState } from 'react'

import {
  DrawerBar,
  DrawerBody,
  DrawerEmpty,
  DrawerHead,
  DrawerList,
  DrawerQuery,
  DrawerRow,
  useDrawerFind,
} from '#app/next/DrawerParts.tsx'
import { useSidebarModel } from '#features/sidebar/api.ts'
import { useWorkspaces } from '#features/sidebar/use-workspaces.ts'
import { findIn } from '#lib/find.ts'
import { Age } from '#lib/RelativeTime.tsx'
import { useSelectionStore } from '#lib/stores/selection-store.ts'
import { useChosenWorkspace } from '#lib/stores/workspace-store.ts'
import { useShownSelection } from '#lib/use-selection-in-address.ts'

import {
  INBOX_TABS,
  inboxQuery,
  notificationGlyph,
  useMarkAllRead,
  validateInboxSearch,
} from './api.ts'
import { notificationFields, notificationHeading, notificationLine } from './drawer-lines.ts'
import { targetOf } from './next-target.ts'
import { useAskingInboxActions } from './use-asking-inbox-actions.tsx'

import styles from './InboxDrawer.module.css'

/** Inbox's drawer: the notifications, newest first. On the Inbox its tabs are the page's own. */
export function InboxDrawer() {
  const navigate = useNavigate()
  const location = useRouterState({ select: (s) => s.location })
  const onPage = location.pathname === '/inbox'
  const search = validateInboxSearch(location.search)
  const shown = useShownSelection(search.item)
  const setOpening = useSelectionStore((s) => s.setOpening)
  const [elsewhere, setElsewhere] = useState<Inbox.Tab>('for-you')
  const tab = onPage ? search.tab : elsewhere
  const query = useQuery(inboxQuery(tab))
  const snoozed = useQuery({ ...inboxQuery('snoozed'), enabled: tab !== 'snoozed' })
  const { workspace } = useWorkspaces(useChosenWorkspace())
  const unread = useSidebarModel(workspace?.slug).data?.inboxUnread ?? 0
  const markAll = useMarkAllRead()
  const snoozedCount = (tab === 'snoozed' ? query : snoozed).data?.items.length ?? 0
  const count: Record<Inbox.Tab, number> = {
    'for-you': unread,
    everything: 0,
    snoozed: snoozedCount,
  }

  const find = useDrawerFind('notifications', onPage)
  const q = find.text.trim()
  const actions = useAskingInboxActions({
    tab,
    linkOf: (item) => targetOf(item)?.link,
    // The page's selection moves on only when it is this one (`useQueuePane`).
    leave: (item) => useSelectionStore.getState().leave?.(item.id),
  })

  const choose = (value: string) => {
    const next = INBOX_TABS.find((t) => t.value === value)?.value
    if (!next) return
    if (onPage)
      void navigate({ to: '/inbox', search: { tab: next, ...(q ? { q } : {}) }, replace: true })
    else setElsewhere(next)
  }

  return (
    <>
      <DrawerHead
        title="Inbox"
        actions={
          <>
            {find.button}
            <Tooltip content="Mark all read" side="bottom">
              <IconButton
                label="Mark all read"
                disabled={unread === 0}
                focusableWhenDisabled
                onClick={() => void markAll.run(undefined)}
              >
                <CheckCheckIcon strokeWidth={2} />
              </IconButton>
            </Tooltip>
          </>
        }
      />
      <DrawerBar>
        <SegmentedControl
          fill
          label="Show"
          value={tab}
          onChange={choose}
          options={INBOX_TABS.map((t) => ({
            value: t.value,
            label: count[t.value] > 0 ? `${t.label} ${count[t.value]}` : t.label,
          }))}
        />
        {find.field}
      </DrawerBar>
      <DrawerBody current={onPage ? shown : undefined}>
        <DrawerQuery query={query} announce="Loading your inbox">
          {({ items: all }) => {
            const items = findIn(all, q, notificationFields)
            if (all.length > 0 && items.length === 0)
              return <DrawerEmpty title="No notification matches" />
            return items.length === 0 ? (
              tab === 'snoozed' ? (
                <DrawerEmpty title="Nothing is snoozed">
                  Snoozed notifications wait here until they come back.
                </DrawerEmpty>
              ) : (
                <DrawerEmpty title="You're caught up">
                  New review requests, mentions and decisions land here.
                </DrawerEmpty>
              )
            ) : (
              <DrawerList label="Notifications">
                {items.map((item) => (
                  <DrawerRow
                    key={item.id}
                    top
                    link={{ to: '/inbox', search: { tab, item: item.id, ...(q ? { q } : {}) } }}
                    current={onPage && shown === item.id}
                    onOpen={() => setOpening(item.id)}
                    menu={actions.menu(item)}
                    unread={item.readAt === null}
                    lead={<Lead item={item} />}
                    title={notificationHeading(item)}
                    detail={notificationLine(item)}
                    meta={<Age iso={item.createdAt} />}
                  />
                ))}
              </DrawerList>
            )
          }}
        </DrawerQuery>
      </DrawerBody>
      {actions.question}
    </>
  )
}

/** Who did it, with what it is about in the corner; a bell for a notice from CirCI itself. */
function Lead({ item }: { item: Inbox.Item }) {
  const glyph = notificationGlyph(item.kind)
  return (
    <span className={styles.lead}>
      {item.actor ? (
        <Avatar
          type="user"
          aria-hidden
          id={item.actor.id}
          name={item.actor.name}
          image={item.actor.image}
          size={28}
        />
      ) : (
        <span className={styles.system}>
          <BellIcon strokeWidth={2} />
        </span>
      )}
      {glyph ? <StatusIcon status={glyph} size={12} decorative className={styles.glyph} /> : null}
    </span>
  )
}
