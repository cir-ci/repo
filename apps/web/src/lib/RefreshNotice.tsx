import { Banner, Button } from '@circi/ui'

import { HttpError } from './http.ts'

/**
 * Whether an error is only a refresh that failed: the page has data from before and keeps showing
 * it, with a `RefreshNotice`. Not when the server says the person may no longer see it (or it is
 * gone): then the old data goes.
 */
export const keepsData = (error: Error, hasData: boolean): boolean =>
  hasData && !(error instanceof HttpError && [401, 403, 404].includes(error.status))

/** Above data that couldn't be refreshed: it may be old, and the way to try again. */
export function RefreshNotice({ onRetry }: RefreshNotice.Props) {
  return (
    <Banner
      tone="warning"
      action={
        onRetry ? (
          <Button size="sm" onClick={onRetry}>
            Try again
          </Button>
        ) : undefined
      }
    >
      Couldn't refresh. This may be out of date.
    </Banner>
  )
}

export namespace RefreshNotice {
  export interface Props {
    onRetry?: (() => void) | undefined
  }
}
