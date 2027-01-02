import type { Build } from '@circi/api'
import type { Menu } from '@circi/ui'
import { useNavigate, useRouter } from '@tanstack/react-router'

import { baselineLink } from '#features/baselines/links.ts'
import { copyLinkItem, copyText, menuEntries, openInNewTabItem, separator } from '#lib/row-menu.ts'

import type { ReviewControls } from './ReviewActions.tsx'
import { ROUTE } from './search.ts'
import { type ShotLinks, useShotHref } from './shot-links.ts'

/** A screenshot row's right-click menu: its decisions (hidden when not allowed), name, and baseline. */
export function useShotMenu(
  project: Build.Detail['project'],
  review: ReviewControls,
  links: ShotLinks,
): (shot: Build.DiffItem) => Menu.Entry[] {
  const navigate = useNavigate({ from: ROUTE })
  const router = useRouter()
  const hrefOf = useShotHref()
  return (d) => {
    const href = hrefOf(links, d.name)
    return menuEntries([
      {
        label: 'Open',
        onSelect: () =>
          void navigate({ search: (prev) => ({ ...prev, shot: d.name }), replace: true }),
      },
      openInNewTabItem(href),
      copyLinkItem(href),
      { label: 'Copy name', onSelect: () => void copyText(d.name, 'Name') },
      (review.canApproveFor(d) || review.canRejectFor(d)) && separator,
      review.canApproveFor(d) && { label: 'Approve', onSelect: () => review.approveFor(d) },
      review.canRejectFor(d) && {
        label: 'Reject',
        tone: 'danger',
        onSelect: () => review.askRejectFor(d),
      },
      d.base !== null && separator,
      d.base !== null && {
        label: 'View baseline',
        onSelect: () =>
          void router.navigate(baselineLink(project.workspaceSlug, project.slug, d.name)),
      },
    ])
  }
}
