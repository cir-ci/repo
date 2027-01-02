import type { Triage } from '@circi/api'
import { ScreenshotPair } from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react'

import { QueueLoading, QueuePanel, QueuePartError } from '#app/next/QueueParts.tsx'
import { buildQuery, fileUrl } from '#features/builds/api/index.ts'
import { shotBadge } from '#features/builds/review-model.ts'
import { useClientLink } from '#lib/use-client-link.ts'
import { useStays } from '#lib/use-stays.ts'

import { openInBuild, snapshotHistoryQuery } from './api.ts'
import { type Frame, frames } from './film.ts'

import styles from './Film.module.css'

/** The server keeps reruns of a commit apart, so a little more than the item's ten commits. */
const BUILDS = 20

/**
 * A flaky screenshot's last commits as a filmstrip: choose one (click, tap, ← and →) to see it beside
 * the commit before.
 */
export function Film({ workspace, item }: Film.Props) {
  const name = item.snapshotName ?? ''
  const query = useQuery({
    ...snapshotHistoryQuery(workspace, item.project.slug, name, undefined, BUILDS),
    enabled: useStays(),
  })
  const film = frames(item.history, query.data?.default ?? [])
  // The build, not its place: a new commit moves the places. The newest until one is chosen.
  const [picked, setPicked] = useState<number>()
  const found = film.findIndex((f) => f.number === picked)
  const at = found < 0 ? film.length - 1 : found
  const strip = useRef<HTMLDivElement>(null)
  // On a phone the strip scrolls sideways: the chosen commit is in view.
  useLayoutEffect(() => {
    const box = strip.current
    const on = box?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (box && on && box.scrollWidth > box.clientWidth)
      box.scrollLeft = on.offsetLeft - box.offsetLeft - (box.clientWidth - on.offsetWidth) / 2
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as another commit is chosen
  }, [at])
  const chosen = film[at]
  if (!chosen) return null

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!by || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    const next = Math.min(film.length - 1, Math.max(0, at + by))
    setPicked(film[next]?.number)
    strip.current?.querySelectorAll('button')[next]?.focus({ preventScroll: true })
  }

  return (
    <QueuePanel
      title={`Last ${film.length} commits on ${item.build.branch ?? 'the default branch'}`}
      note="Choose one to compare it with the commit before"
    >
      {/* oxlint-disable-next-line jsx-a11y/interactive-supports-focus -- its buttons take the focus; the arrows move between them */}
      <div
        ref={strip}
        role="group"
        aria-label="Commits"
        className={styles.strip}
        onKeyDown={onKeyDown}
      >
        {film.map((f, i) => (
          <button
            key={f.number}
            type="button"
            className={styles.frame}
            aria-pressed={i === at}
            tabIndex={i === at ? 0 : -1}
            aria-label={`Build #${f.number}, ${f.note}`}
            data-changed={f.changed ? '' : undefined}
            onClick={() => setPicked(f.number)}
          >
            {f.image ? (
              <img src={fileUrl(f.image.thumbnail ?? f.image.sha256)} alt="" />
            ) : (
              <span className={styles.blank} />
            )}
            <span className={styles.number}>#{f.number}</span>
            <small className={styles.note}>{f.note}</small>
          </button>
        ))}
      </div>
      {query.isError ? (
        <div className={styles.part}>
          <QueuePartError onRetry={() => void query.refetch()}>
            The images couldn't be loaded.
          </QueuePartError>
        </div>
      ) : query.data ? (
        <Compare
          key={chosen.number}
          workspace={workspace}
          item={item}
          before={film[at - 1]}
          after={chosen}
        />
      ) : (
        <QueueLoading label="Loading the images" />
      )}
    </QueuePanel>
  )
}

/** A commit beside the one before it, on the stage. */
function Compare({
  workspace,
  item,
  before,
  after,
}: {
  workspace: string
  item: Triage.Item
  before: Frame | undefined
  after: Frame
}) {
  const clientLink = useClientLink()
  const name = item.snapshotName ?? ''
  const stays = useStays()
  // Where and how much it changed is the build's own comparison: only when that was with this commit.
  const detail = useQuery({
    ...buildQuery(workspace, item.project.slug, after.number),
    enabled: stays && after.changed && before !== undefined,
  }).data
  const shot =
    detail && before && detail.baseline?.number === before.number
      ? detail.diffs.find((d) => d.name === name && d.status === 'changed')
      : undefined
  const says = [
    shot ? `${shotBadge(shot)} changed` : after.changed && before ? 'Changed' : '',
    !before
      ? 'The oldest of these commits'
      : after.backTo !== undefined
        ? `the same image as #${after.backTo}`
        : after.changed
          ? ''
          : 'The same image',
  ]
    .filter(Boolean)
    .join(', ')
  const caption = (number: number) => {
    const link = clientLink(
      openInBuild(workspace, item.project.slug, { ...item, build: { number } }),
    )
    return (
      <a href={link.href} onClick={link.onClick} aria-label={`Open ${name} in build #${number}`}>
        Build #{number}
      </a>
    )
  }
  const picture = (f: Frame) =>
    f.image && {
      src: fileUrl(f.image.sha256),
      alt: `${name} in build #${f.number}`,
      width: f.image.width,
      height: f.image.height,
    }
  const [left, right] = [before ? picture(before) : null, picture(after)]
  return (
    <div className={styles.stage}>
      <div className={styles.captions} data-single={before ? undefined : ''}>
        {before ? <span>{caption(before.number)}</span> : null}
        <span>
          {caption(after.number)} <span className={styles.says}>{says}</span>
        </span>
      </div>
      {right && (left || !before) ? (
        <ScreenshotPair size="lg" before={left} after={right} areas={shot?.changedAreas} />
      ) : (
        <p className={styles.says}>CirCI no longer has one of these images.</p>
      )}
    </div>
  )
}

export namespace Film {
  export interface Props {
    workspace: string
    item: Triage.Item
  }
}
