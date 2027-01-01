import type { Build, ReviewStatus } from '@circi/api'
import {
  ContextMenu,
  Link,
  ListGroup,
  type Menu,
  ReviewIcon,
  StatusIcon,
  Text,
  Tooltip,
} from '@circi/ui'
import { memo, type MouseEvent, type ReactNode, useDeferredValue, useState } from 'react'

import { useActionTarget } from '#lib/use-action-target.ts'
import { isPlainClick } from '#lib/use-client-link.ts'

import { screenshotLabel, screenshotStatus, shotDecision, type ShotKind } from './diff-status.ts'
import { shotBadge, type ShotGroup } from './review-model.ts'
import { type ShotLinks, useShotHref } from './shot-links.ts'

import styles from './BuildReview.module.css'

/**
 * A build's screenshots by group: every one a real link, all of them in the page (so find in page,
 * the keyboard and a screen reader reach each), thousands in a large build. A key press must stay
 * quick with that many, so a row draws again only when something it shows changes: give this
 * stable `links` and `onOpen`, and pass a row what it shows rather than what that is worked out
 * from. The right-click menu is one per group, filled in for the row it opens on.
 */
export function ShotList({
  groups,
  isOpen,
  onOpenChange,
  selectedId,
  isDefault,
  review,
  threads,
  links,
  onOpen,
  menu,
}: ShotList.Props) {
  // The addresses carry the compare mode: changing it draws the image first, then the rows.
  const settled = useDeferredValue(links)
  return groups.map((g) => (
    <div key={g.kind} data-group-id={g.kind} className={styles.group}>
      <ListGroup
        id={`shots-${g.kind}`}
        label={g.title}
        count={g.items.length}
        glyph={<StatusIcon status={screenshotStatus(g.kind, 'pending')} decorative />}
        expanded={isOpen(g)}
        onExpandedChange={(expanded) => onOpenChange(g, expanded)}
      >
        <GroupMenu items={g.items} menu={menu}>
          <ul className={styles.rows} aria-labelledby={`shots-${g.kind}`}>
            {g.items.map((d) => (
              <ShotRow
                key={d.id}
                shot={d}
                kind={g.kind}
                decision={shotDecision(d, review)}
                selected={d.id !== selectedId ? undefined : isDefault ? 'default' : 'chosen'}
                threads={threads.get(d.name) ?? 0}
                links={settled}
                onOpen={onOpen}
              />
            ))}
          </ul>
        </GroupMenu>
      </ListGroup>
    </div>
  ))
}

const ShotRow = memo(function ShotRow({
  shot,
  kind,
  decision,
  selected,
  threads,
  links,
  onOpen,
}: ShotRow.Props) {
  const hrefOf = useShotHref()
  return (
    <li data-row-id={shot.id}>
      <Link
        href={hrefOf(links, shot.name)}
        // Current only when chosen in the URL; the default one gets the same marker through
        // `data-default`.
        aria-current={selected === 'chosen' ? 'page' : undefined}
        data-default={selected === 'default' ? '' : undefined}
        data-selected={selected ? '' : undefined}
        className={styles.row}
        onClick={(event: MouseEvent<HTMLElement>) => {
          if (!isPlainClick(event)) return
          event.preventDefault()
          onOpen(shot)
        }}
      >
        <StatusIcon
          status={screenshotStatus(kind, decision)}
          size={12}
          label={screenshotLabel(kind, decision)}
        />
        <Tooltip content={shot.name}>
          <Text className={styles.name}>{shot.name}</Text>
        </Tooltip>
        {threads > 0 ? (
          <span
            className={styles.threads}
            role="img"
            aria-label={`${threads} comment ${threads === 1 ? 'thread' : 'threads'}`}
          >
            <ReviewIcon size={11} />
            {threads}
          </span>
        ) : null}
        <Text variant="mono" tone="secondary">
          {shotBadge(shot)}
        </Text>
      </Link>
    </li>
  )
})

/**
 * One menu for a group's rows: `menu` is asked for the row it opens on. It stays that row's, and
 * closes if the row leaves the group; between two rows it doesn't open.
 */
function GroupMenu({ items, menu, children }: GroupMenu.Props) {
  const opened = useActionTarget(items, (d) => d.id)
  // What the menu shows while it fades out, after its row is gone.
  const [last, setLast] = useState<Build.DiffItem>()
  const shot = opened.target ?? last
  return (
    <ContextMenu
      open={opened.target !== undefined}
      items={shot ? menu(shot) : NO_ROW}
      onOpenChange={(open, details) => {
        const { target } = details.event
        const id =
          open && target instanceof Element
            ? target.closest('[data-row-id]')?.getAttribute('data-row-id')
            : undefined
        const row = items.find((d) => d.id === id)
        if (row) {
          setLast(row)
          opened.openFor(row)
        } else {
          if (open) details.cancel()
          opened.close()
        }
      }}
    >
      {children}
    </ContextMenu>
  )
}

/** Before the first right click: the menu needs an entry to listen for one. */
const NO_ROW: Menu.Entry[] = [{ label: 'Open', disabled: true, onSelect: () => {} }]

export namespace ShotList {
  export interface Props {
    groups: readonly ShotGroup[]
    isOpen: (group: ShotGroup) => boolean
    onOpenChange: (group: ShotGroup, open: boolean) => void
    selectedId: string | undefined
    /** The selected one was picked for the person, not chosen in the address. */
    isDefault: boolean
    /** The build's own review, for screenshots without a decision of theirs. */
    review: ReviewStatus
    /** Comment threads by screenshot name. */
    threads: ReadonlyMap<string, number>
    /** What a row's address keeps from the page's. Must be the same object between renders. */
    links: ShotLinks
    /** A row was clicked. Must be the same function between renders. */
    onOpen: (shot: Build.DiffItem) => void
    /** The right-click menu of a row. */
    menu: (shot: Build.DiffItem) => Menu.Entry[]
  }
}

namespace ShotRow {
  export interface Props {
    shot: Build.DiffItem
    kind: ShotKind
    decision: ReviewStatus
    selected: 'chosen' | 'default' | undefined
    threads: number
    links: ShotLinks
    onOpen: (shot: Build.DiffItem) => void
  }
}

namespace GroupMenu {
  export interface Props {
    items: readonly Build.DiffItem[]
    menu: (shot: Build.DiffItem) => Menu.Entry[]
    children: ReactNode
  }
}
