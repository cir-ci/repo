import type { Build } from '@circi/api'
import { useAnnounce } from '@circi/ui'
import { useEffect, useRef } from 'react'

import { isActive } from '#features/builds/api/index.ts'

/** Tells screen reader users once when a build they're watching finishes processing. */
export function useProcessingAnnouncement(data: Build.Detail | undefined) {
  const announce = useAnnounce()
  const wasActive = useRef<boolean | undefined>(undefined)
  useEffect(() => {
    if (!data) return
    const active = isActive(data.build.status)
    if (wasActive.current && !active) {
      const c = data.build.counts
      announce(
        `Build #${data.build.number} processed: ${c.changed} changed, ${c.added} added, ${c.removed} removed.`,
      )
    }
    wasActive.current = active
  }, [data, announce])
}
