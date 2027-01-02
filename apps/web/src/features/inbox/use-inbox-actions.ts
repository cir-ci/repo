import type { Inbox } from '@circi/api'
import type { Menu } from '@circi/ui'
import { type NavigateOptions, useNavigate, useRouter } from '@tanstack/react-router'

import {
  copyLinkItem,
  menuEntries,
  openInNewTabItem,
  separator,
  snoozeItems,
} from '#lib/row-menu.ts'
import type { SnoozeChoice } from '#lib/snooze.ts'

import {
  awaitsYourReview,
  notificationTarget,
  useApproveBuild,
  useRemoveNotification,
  useSetRead,
  useSnoozeNotification,
  useUnsnoozeNotification,
} from './api.ts'

/**
 * What can be done with a notification, for the page and for the next design's drawer. Each change
 * acts at once and its toast offers Undo (the server takes it back). One that deals with the
 * notification calls `leave` first, so the next is selected in the same step.
 */
export function useInboxActions({
  tab,
  leave,
  linkOf = notificationTarget,
}: useInboxActions.Options): useInboxActions.Result {
  const navigate = useNavigate()
  const router = useRouter()
  const setRead = useSetRead()
  const snoozeIt = useSnoozeNotification()
  const unsnoozeIt = useUnsnoozeNotification()
  const removeIt = useRemoveNotification()
  const approveIt = useApproveBuild()

  const markRead = (item: Inbox.Item) => {
    if (!item.readAt) void setRead.run({ id: item.id, read: true, quiet: true })
  }
  const open = (item: Inbox.Item) => {
    markRead(item)
    const target = linkOf(item)
    if (target) void navigate(target)
  }
  const toggleRead = (item: Inbox.Item) => void setRead.run({ id: item.id, read: !item.readAt })
  const snooze = (item: Inbox.Item, choice: SnoozeChoice) => {
    leave(item)
    void snoozeIt.run({ id: item.id, choice })
  }
  const unsnooze = (item: Inbox.Item) => {
    leave(item)
    void unsnoozeIt.run(item.id)
  }
  const remove = (item: Inbox.Item) => {
    leave(item)
    void removeIt.run(item.id)
  }
  const approve = (item: Inbox.Item) => {
    leave(item)
    void approveIt.run(item)
  }

  /** A row's right-click menu: what the pane's buttons and keys do, for that notification. */
  const menu = (item: Inbox.Item) => {
    const target = linkOf(item)
    const href = target ? router.buildLocation(target).href : undefined
    return menuEntries([
      target && { label: 'Open', onSelect: () => open(item) },
      href !== undefined && openInNewTabItem(href),
      href !== undefined && copyLinkItem(href),
      { label: item.readAt ? 'Mark unread' : 'Mark read', onSelect: () => toggleRead(item) },
      separator,
      ...(tab === 'snoozed'
        ? [{ label: 'Unsnooze', onSelect: () => unsnooze(item) }]
        : snoozeItems(false, (choice) => snooze(item, choice))),
      awaitsYourReview(item) && { label: 'Approve all', onSelect: () => approve(item) },
      separator,
      { label: 'Delete', tone: 'danger', onSelect: () => remove(item) },
    ])
  }

  return {
    markRead,
    open,
    toggleRead,
    snooze,
    unsnooze,
    remove,
    approve,
    menu,
    error: [setRead, snoozeIt, unsnoozeIt, removeIt, approveIt].find((m) => m.error)?.error ?? null,
  }
}

export namespace useInboxActions {
  export interface Options {
    /** Where opening it leads; `notificationTarget` by default. */
    linkOf?: (item: Inbox.Item) => NavigateOptions | undefined
    tab: Inbox.Tab
    /** The notification is about to leave the list (`useSelectableList`'s). */
    leave: (item: Inbox.Item) => void
  }
  type Act = (item: Inbox.Item) => void
  export interface Result {
    /** Without a toast: it only follows from opening or seeing it. */
    markRead: Act
    /** Goes to what it is about. */
    open: Act
    toggleRead: Act
    snooze: (item: Inbox.Item, choice: SnoozeChoice) => void
    unsnooze: Act
    remove: Act
    approve: Act
    menu: (item: Inbox.Item) => Menu.Entry[]
    /** Why the last change failed. */
    error: Error | null
  }
}
