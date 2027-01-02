import type { Inbox, NotificationKind } from '@circi/api'

import { buildHeading } from '#features/builds/build-title.ts'

import { inboxFields, notificationText, text } from './api.ts'

/** A row's first line in the drawer: the build it is about, or what happened where there is none. */
export function notificationHeading(item: Inbox.Item): string {
  // Nobody asks about a failed build: it is in the Inbox because it failed.
  if (item.build?.status === 'error')
    return `Build #${item.build.number} failed${item.build.branch ? ` on ${item.build.branch}` : ''}`
  return item.build
    ? buildHeading(item.build.number, item.build.title)
    : notificationText(item).title
}

/** The line under it: what happened, with the build left out since the first line names it. */
export function notificationLine(item: Inbox.Item): string {
  if (!item.build) return notificationText(item).detail ?? item.project?.name ?? ''
  const who = item.actor ? firstWord(item.actor.name) : undefined
  const snippet = item.kind === 'mentioned' ? text(item.payload['snippet']) : undefined
  const lines: Partial<Record<NotificationKind, string>> = {
    review_requested: who ? `${who} asked you to review` : 'A review rule asked you to review',
    review_re_requested: who
      ? `${who} asked you to review again`
      : 'A review rule asked you to review again',
    mentioned: snippet ? `${who ?? 'Someone'}: ${snippet}` : `${who ?? 'Someone'} mentioned you`,
    build_approved: `${who ?? 'Someone'} approved it`,
    build_rejected: `${who ?? 'Someone'} rejected it`,
    review_overdue:
      item.payload['cc'] === true
        ? `${who ?? 'Someone'}'s review is overdue`
        : 'Your review is overdue',
  }
  return lines[item.kind] ?? notificationText(item).title
}

const firstWord = (name: string) => name.split(/\s+/)[0] ?? name

/** What finding looks at: what today's list has, and the heading this design's rows show. */
export const notificationFields = (item: Inbox.Item) => [
  notificationHeading(item),
  ...inboxFields(item),
]
