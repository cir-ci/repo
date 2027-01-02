import type { Inbox } from '@circi/api'
import type { NavigateOptions } from '@tanstack/react-router'

import { notificationTarget, openLabel, text } from './api.ts'

/** The next design's triage is where a notice about triage leads; the others go where they always did. */
export function targetOf(item: Inbox.Item): { link: NavigateOptions; label: string } | undefined {
  const name = text(item.payload['name'])
  if (
    (item.kind === 'flaky_detected' || item.kind === 'triage_assigned') &&
    item.workspace &&
    item.project
  )
    return {
      link: {
        to: '/$workspace/$project/triage',
        params: { workspace: item.workspace.slug, project: item.project.slug },
        ...(item.kind === 'flaky_detected' && name ? { search: { item: `flaky:${name}` } } : {}),
      },
      label: 'Open in Triage',
    }
  const link = notificationTarget(item)
  return link && { link, label: openLabel(item) }
}
