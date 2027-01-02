import { Avatar, Checkbox, Footprint, StatusIcon, visuallyHidden } from '@circi/ui'
import { memo, type MouseEvent } from 'react'

import { buildState } from '#features/builds/build-state.ts'
import type { BuildRow } from '#features/builds/list/use-build-actions.tsx'
import { Age } from '#lib/RelativeTime.tsx'

import type { Property } from './display.ts'

import styles from './BuildListRow.module.css'

/** What changed in a build, in words: "1 changed, 2 added". */
export function changesText(b: BuildRow): string {
  const { changed, added, removed, failed, total } = b.counts
  const parts = [
    changed ? `${changed} changed` : '',
    added ? `${added} added` : '',
    removed ? `${removed} removed` : '',
    failed ? `${failed} couldn't be read` : '',
  ].filter(Boolean)
  if (parts.length > 0) return parts.join(', ')
  if (b.status !== 'complete') return buildState(b).label
  return total === 0 ? 'No screenshots' : 'No changes'
}

/**
 * One build of the next design's list. The whole row is its link; the checkbox lies above it. Memoized:
 * moving the selection redraws two rows, not the window.
 */
export const BuildListRow = memo(function BuildListRow({
  build: b,
  show,
  selected,
  checked,
  href,
  onOpen,
  onCheck,
  selectable,
}: BuildListRow.Props) {
  const state = buildState(b)
  const shows = (p: Property) => show.includes(p)
  const author = b.author ? (b.author.name ?? b.author.login) : undefined
  const preview = b.preview ?? []
  const hidden = b.counts.changed + b.counts.added + b.counts.removed - preview.length
  const changed = preview.length > 0
  return (
    <div
      className={styles.row}
      data-current={selected ? '' : undefined}
      data-checked={checked ? '' : undefined}
    >
      <a className={styles.link} href={href} onClick={(event) => onOpen(b, event)}>
        <StatusIcon status={state.status} label={state.label} />
        {checked ? <span style={visuallyHidden}>Selected, </span> : null}
        <span className={styles.number}>{b.title ? `#${b.number}` : ''}</span>
        <span className={styles.title}>{b.title ?? `Build #${b.number}`}</span>
        {b.project ? <span className={styles.quiet}>{b.project.name}</span> : null}
        {shows('branch') && b.branch ? (
          <span className={styles.branch} title={b.branch}>
            {b.branch}
          </span>
        ) : null}
        {b.name === 'default' ? null : <span className={styles.tag}>{b.name}</span>}
      </a>
      {selectable ? (
        <Checkbox
          className={styles.check}
          label={<span style={visuallyHidden}>Select build #{b.number}</span>}
          checked={checked}
          onCheckedChange={() => onCheck(b)}
        />
      ) : null}
      <span className={styles.meta}>
        {shows('footprint') ? (
          <span className={styles.prints}>
            {preview.map((p) => (
              <Footprint key={p.name} status={p.status} footprint={p.footprint} />
            ))}
            {changed && hidden > 0 ? <span className={styles.more}>+{hidden}</span> : null}
          </span>
        ) : null}
        {shows('changes') ? (
          <span
            className={styles.changes}
            data-failed={state.kind === 'failed' ? '' : undefined}
            title={changesText(b)}
          >
            {changesText(b)}
          </span>
        ) : null}
        {shows('commit') ? <span className={styles.commit}>{b.commitSha.slice(0, 7)}</span> : null}
        {shows('pr') ? (
          <span className={styles.pr} title={b.prNumber ? undefined : (b.branch ?? undefined)}>
            {b.prNumber ? `PR #${b.prNumber}` : b.branch}
          </span>
        ) : null}
        {shows('author') ? (
          <span className={styles.author} title={author}>
            {b.author && author ? (
              <Avatar type="user" id={b.author.login} name={author} image={null} size={20} />
            ) : null}
          </span>
        ) : null}
        {shows('age') ? (
          <span className={styles.age}>
            <Age iso={b.createdAt} />
          </span>
        ) : null}
      </span>
    </div>
  )
})

export namespace BuildListRow {
  export interface Props {
    build: BuildRow
    show: readonly Property[]
    /** The row the keyboard is at. */
    selected: boolean
    /** Ticked for a bulk action. */
    checked: boolean
    selectable: boolean
    href: string
    onOpen: (build: BuildRow, event: MouseEvent<HTMLElement>) => void
    onCheck: (build: BuildRow) => void
  }
}
