import { Button, EmptyState, RefreshIcon, useDesign, WarningIcon } from '@circi/ui'
import type { ErrorComponentProps } from '@tanstack/react-router'

import { PageHeading } from '#lib/PageHeading.tsx'

/**
 * What takes a page's place in the next design when it breaks (a bug in it, or its code didn't
 * arrive), beside a menu that still works. Everyone downloads it with the app: when a page's code
 * can't be fetched, this couldn't be either. Without the design switch the error goes on to the
 * router's own message for the whole app, as if this weren't here.
 */
export function AppError({ error }: ErrorComponentProps) {
  if (useDesign() !== 'next') throw error
  const online = navigator.onLine
  return (
    <>
      <PageHeading title="Error" />
      <EmptyState
        headingLevel={2}
        tone="failed"
        icon={<WarningIcon />}
        title={online ? 'This page stopped working' : "You're offline"}
        action={
          <Button variant="primary" leading={<RefreshIcon />} onClick={() => location.reload()}>
            Reload
          </Button>
        }
      >
        <span role="alert">
          {online
            ? `If reloading doesn't help, tell whoever runs this server: ${error instanceof Error ? error.message : 'unknown error'}`
            : 'The page opens once you have a connection again.'}
        </span>
      </EmptyState>
    </>
  )
}
