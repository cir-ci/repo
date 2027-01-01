import type { Triage } from '@circi/api'
import type { listTriage } from '@circi/db/queries'

/** A triage item as the API sends it. */
export function presentTriageItem(item: listTriage.Item): Triage.Item {
  return {
    ...item,
    build: { ...item.build, createdAt: item.build.createdAt.toISOString() },
    snoozedUntil: item.snoozedUntil?.toISOString() ?? null,
  }
}
