import { useDesign } from '@circi/ui'
import { useParams } from '@tanstack/react-router'
import { lazy, Suspense } from 'react'

import { NotFound } from '#app/NotFound.tsx'

const NextTriagePage = lazy(() => import('./NextTriagePage.tsx'))

/** The whole workspace's triage, which the next design's rail opens. */
export function WorkspaceTriagePage() {
  const { workspace = '' } = useParams({ strict: false })
  // The address is the next design's: today's app has no page here.
  return useDesign() === 'next' ? (
    <Suspense fallback={null}>
      <NextTriagePage key={workspace} workspace={workspace} />
    </Suspense>
  ) : (
    <NotFound />
  )
}
