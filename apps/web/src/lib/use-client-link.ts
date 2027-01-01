import { type NavigateOptions, useRouter } from '@tanstack/react-router'
import type { MouseEvent } from 'react'

/** A click that follows a link in this tab: no modifier (a new tab, a download), the main button. */
export const isPlainClick = (event: MouseEvent<HTMLElement>): boolean =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

/**
 * `href` and `onClick` for something that goes to a route: a real address (open in a new tab,
 * copy the link) and, on a plain click, client-side navigation with no page reload. Spread it on
 * `ListRow`, `Button` (with `href`) or `Breadcrumbs` items.
 */
export function useClientLink() {
  const router = useRouter()
  return (link: NavigateOptions) => ({
    href: router.buildLocation(link).href,
    onClick: (event: MouseEvent<HTMLElement>) => {
      if (!isPlainClick(event)) return
      event.preventDefault()
      void router.navigate(link)
    },
  })
}
