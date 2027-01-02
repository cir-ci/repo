import { EmptyState, useDesign } from '@circi/ui'

import { PageHeading } from '#lib/PageHeading.tsx'
import { RouterLink } from '#lib/router-link.ts'

/** The 404 page, rendered inside the shell. */
export function NotFound() {
  // The next design's pane always has its header line, with the page's name as the heading.
  const next = useDesign() === 'next'
  return (
    <>
      {next ? <PageHeading title="Not found" /> : null}
      <EmptyState headingLevel={next ? 2 : 1} title="This page doesn't exist">
        Check the address, or start again from the <RouterLink to="/">list of projects</RouterLink>.
      </EmptyState>
    </>
  )
}
