import type { Triage } from '@circi/api'
import type { Menu } from '@circi/ui'
import { useNavigate, useRouter } from '@tanstack/react-router'

import {
  copyLinkItem,
  menuEntries,
  openInNewTabItem,
  separator,
  snoozeItems,
} from '#lib/row-menu.ts'
import type { SnoozeChoice } from '#lib/snooze.ts'

import {
  canRerun,
  openInBuild,
  useAssignTriage,
  useDismissTriage,
  useRerunTriage,
  useSnoozeTriage,
  useUnsnoozeTriage,
} from './api.ts'

/**
 * What can be done with a triage item, for the page and for the next design's drawer. Each change
 * acts at once and its toast offers Undo (the server takes it back). One that takes the item out of
 * the queue calls `leave` first, so its neighbor is selected in the same step.
 */
export function useTriageActions({
  workspace,
  me,
  leave,
  onHandled,
}: useTriageActions.Options): useTriageActions.Result {
  const navigate = useNavigate()
  const router = useRouter()
  const assignIt = useAssignTriage(workspace)
  const snoozeIt = useSnoozeTriage(workspace)
  const unsnoozeIt = useUnsnoozeTriage(workspace)
  const dismissIt = useDismissTriage(workspace)
  const rerunIt = useRerunTriage(workspace)

  const handle = (item: Triage.Item, change: () => Promise<boolean>) => {
    leave(item)
    void change().then((made) => {
      if (made) onHandled?.(item)
    })
  }
  const linkOf = (item: Triage.Item) => openInBuild(workspace, item.project.slug, item)
  const isMine = (item: Triage.Item) => me !== undefined && item.assignee?.id === me.id

  const open = (item: Triage.Item) => void navigate(linkOf(item))
  const snooze = (item: Triage.Item, choice: SnoozeChoice) =>
    handle(item, () => snoozeIt.run({ ref: item, choice }))
  // Waking an item keeps it selected: it moves from the Snoozed group into the queue.
  const unsnooze = (item: Triage.Item) => void unsnoozeIt.run({ ref: item })
  const dismiss = (item: Triage.Item) => handle(item, () => dismissIt.run({ ref: item }))
  const rerun = (item: Triage.Item) => handle(item, () => rerunIt.run({ ref: item }))
  const assign = (item: Triage.Item) => {
    if (!me) return
    void assignIt.run({
      ref: item,
      assignee: isMine(item)
        ? null
        : { id: me.id, name: me.name, image: me.image ?? null, auto: false },
    })
  }

  /** A row's right-click menu: what the page's buttons and the keys do, for that item. */
  const menu = (item: Triage.Item) => {
    const href = router.buildLocation(linkOf(item)).href
    return menuEntries([
      { label: 'Open in build', onSelect: () => open(item) },
      openInNewTabItem(href),
      copyLinkItem(href),
      separator,
      canRerun(item) && { label: 'Re-run comparison', onSelect: () => rerun(item) },
      me
        ? { label: isMine(item) ? 'Unassign me' : 'Assign to me', onSelect: () => assign(item) }
        : null,
      ...(item.snoozed
        ? [{ label: 'Unsnooze', onSelect: () => unsnooze(item) }]
        : snoozeItems(true, (choice) => snooze(item, choice))),
      { label: 'Dismiss', onSelect: () => dismiss(item) },
    ])
  }

  return {
    open,
    snooze,
    unsnooze,
    dismiss,
    rerun,
    assign,
    isMine,
    menu,
    error: [assignIt, snoozeIt, unsnoozeIt, dismissIt, rerunIt].find((m) => m.error)?.error ?? null,
  }
}

export namespace useTriageActions {
  export interface Options {
    workspace: string
    /** The signed-in person. */
    me: { id: string; name: string; image?: string | null | undefined } | undefined
    /** The item is about to leave the queue. */
    leave: (item: Triage.Item) => void
    /** It was dealt with (snoozed, dismissed, compared again) and the server has it. */
    onHandled?: (item: Triage.Item) => void
  }
  type Act = (item: Triage.Item) => void
  export interface Result {
    open: Act
    snooze: (item: Triage.Item, choice: SnoozeChoice) => void
    unsnooze: Act
    dismiss: Act
    rerun: Act
    /** To me, or away from me when it is mine. */
    assign: Act
    isMine: (item: Triage.Item) => boolean
    menu: (item: Triage.Item) => Menu.Entry[]
    error: Error | null
  }
}
