import type { Build, ReviewStatus } from '@circi/api'
import {
  ChevronRightIcon,
  ExpandMoreIcon,
  Footprint,
  IconButton,
  ChevronLeftIcon,
  ListIcon,
  type Menu,
  MessageSquareIcon,
  StatusIcon,
  Tooltip,
} from '@circi/ui'
import {
  type KeyboardEvent,
  memo,
  type MouseEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { fileUrl } from '#features/builds/api/index.ts'
import {
  screenshotLabel,
  screenshotStatus,
  shotDecision,
  type ShotKind,
} from '#features/builds/diff-status.ts'
import { shotBadge, type ShotGroup } from '#features/builds/review-model.ts'
import { type ShotLinks, useShotHref } from '#features/builds/shot-links.ts'
import { ShotMenu } from '#features/builds/ShotMenu.tsx'
import { isPlainClick } from '#lib/use-client-link.ts'

import { stripEntries, stripOffsets, type StripSizes, stripWindow } from './strip-model.ts'

import styles from './Strip.module.css'

/** Along the strip, in px; the stylesheet takes them from here. */
const SIZES = {
  footprints: { heading: 28, shot: 87 },
  names: { heading: 28, shot: 44 },
  phone: { heading: 84, shot: 68 },
} satisfies Record<string, StripSizes>

/** Drawn before and after what is in view, in px. */
const EXTRA = 400
/** More than these are drawn as shares of one bar. */
const MAX_TICKS = 40

/**
 * A build's screenshots beside the stage (over it on a phone): footprints with the end of their
 * names, or a list of full names. Only what is in view is in the page, and always the current one,
 * so thousands scroll as smoothly as ten and the keyboard never loses its place.
 */
export function Strip(props: Strip.Props) {
  const { groups, selected, names, phone, unchangedOpen, progress, onStep } = props
  const wide = names && !phone
  const sizes = phone ? SIZES.phone : wide ? SIZES.names : SIZES.footprints
  const scroller = useRef<HTMLDivElement>(null)
  const entries = useMemo(
    () => stripEntries(groups, { headings: wide, unchangedOpen }),
    [groups, wide, unchangedOpen],
  )
  const offsets = useMemo(() => stripOffsets(entries, sizes), [entries, sizes])
  const items = useMemo(
    () => entries.flatMap((e) => (e.type === 'shot' ? [e.shot] : [])),
    [entries],
  )
  const [[start, end], setWindow] = useState<readonly [number, number]>([0, 24])
  const measure = () => {
    const el = scroller.current
    if (!el) return
    const from = phone ? el.scrollLeft : el.scrollTop
    const next = stripWindow(
      offsets,
      from,
      from + (phone ? el.clientWidth : el.clientHeight),
      EXTRA,
    )
    setWindow((was) => (was[0] === next[0] && was[1] === next[1] ? was : next))
  }
  useLayoutEffect(() => {
    measure()
    const el = scroller.current
    if (!el) return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `measure` is made of these
  }, [offsets, phone])

  // The current screenshot stays in view, and keeps the focus if the strip had it.
  const current = entries.findIndex((e) => e.type === 'shot' && e.shot === selected)
  const name = selected?.name
  useLayoutEffect(() => {
    const el = scroller.current
    const from = offsets[current]
    const to = offsets[current + 1]
    if (!el || from === undefined || to === undefined) return
    const at = phone ? el.scrollLeft : el.scrollTop
    const length = phone ? el.clientWidth : el.clientHeight
    const target = from < at ? from : to > at + length ? to - length : at
    if (target !== at) el.scrollTo(phone ? { left: target } : { top: target })
    if (el.contains(document.activeElement))
      el.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true })
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once for each move
  }, [name, current, wide, phone])

  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key]
    if (step === undefined || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    onStep(step === 1 ? 1 : -1)
  }

  const shown = entries.flatMap((entry, index) =>
    (index >= start && index < end) || index === current ? [{ entry, index }] : [],
  )
  return (
    <nav
      aria-label="Screenshots"
      className={styles.root}
      data-names={wide ? '' : undefined}
      data-phone={phone ? '' : undefined}
    >
      <div className={styles.head}>
        {progress.total > 0 ? (
          <span>
            <span aria-hidden="true">
              {wide
                ? `${progress.reviewed} of ${progress.total} reviewed`
                : `${progress.reviewed}/${progress.total}`}
            </span>
            <span className={styles.hidden}>
              {progress.reviewed} of {progress.total} reviewed
            </span>
          </span>
        ) : (
          <span />
        )}
        {phone ? null : (
          <Tooltip content={names ? 'Show footprints' : 'Show names'}>
            <IconButton
              label="Screenshot names"
              aria-pressed={names}
              onClick={() => props.onNames(!names)}
            >
              {names ? <ChevronLeftIcon /> : <ListIcon />}
            </IconButton>
          </Tooltip>
        )}
      </div>
      {progress.total > 1 && !phone ? <Ticks decisions={props.decisions} /> : null}
      <ShotMenu items={items} menu={props.menu}>
        {/* The links in it take the keys; the arrows only move between them. */}
        {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions */}
        <div
          ref={scroller}
          className={styles.scroller}
          onScroll={measure}
          onKeyDown={onKeyDown}
          data-strip=""
        >
          <ul
            className={styles.list}
            style={phone ? { width: offsets.at(-1) } : { height: offsets.at(-1) }}
          >
            {shown.map(({ entry, index }) => {
              const at = offsets[index] ?? 0
              const size = sizes[entry.type]
              if (entry.type === 'heading') {
                return (
                  <li
                    key={`group-${entry.group.kind}`}
                    className={styles.place}
                    style={phone ? { left: at, width: size } : { top: at, height: size }}
                  >
                    {entry.folds ? (
                      <button
                        type="button"
                        className={styles.group}
                        aria-expanded={unchangedOpen}
                        aria-label={`Unchanged, ${entry.group.items.length}`}
                        onClick={() => props.onUnchangedOpen(!unchangedOpen)}
                      >
                        {wide ? entry.group.title : 'Same'} <span>{entry.group.items.length}</span>
                        {unchangedOpen ? (
                          <ExpandMoreIcon size={12} />
                        ) : (
                          <ChevronRightIcon size={12} />
                        )}
                      </button>
                    ) : (
                      <div className={styles.group}>
                        {entry.group.title} <span>{entry.group.items.length}</span>
                      </div>
                    )}
                  </li>
                )
              }
              const { shot } = entry
              return (
                <Card
                  key={shot.id}
                  shot={shot}
                  kind={entry.group.kind}
                  decision={shotDecision(shot, props.review)}
                  current={shot === selected}
                  position={entry.position + 1}
                  count={items.length}
                  threads={props.threads.get(shot.name) ?? 0}
                  wide={wide}
                  phone={phone}
                  at={at}
                  size={size}
                  links={props.links}
                  onOpen={props.onOpen}
                />
              )
            })}
          </ul>
        </div>
      </ShotMenu>
    </nav>
  )
}

const Card = memo(function Card(props: Card.Props) {
  const { shot, kind, decision, current, threads, wide, phone, links } = props
  const hrefOf = useShotHref()
  const badge = shotBadge(shot)
  const label = [
    shot.name,
    screenshotLabel(kind, decision),
    badge,
    threads > 0 ? `${threads} comment ${threads === 1 ? 'thread' : 'threads'}` : '',
  ]
  const picture = <Mark shot={shot} small={wide} />
  return (
    <li
      className={styles.place}
      style={phone ? { left: props.at, width: props.size } : { top: props.at, height: props.size }}
      aria-setsize={props.count}
      aria-posinset={props.position}
      data-row-id={shot.id}
    >
      <a
        href={hrefOf(links, shot.name)}
        className={styles.card}
        aria-current={current ? 'true' : undefined}
        aria-label={label.filter(Boolean).join(', ')}
        title={shot.name}
        tabIndex={current ? 0 : -1}
        onClick={(event: MouseEvent<HTMLElement>) => {
          if (!isPlainClick(event)) return
          event.preventDefault()
          props.onOpen(shot, event.detail > 0)
        }}
      >
        {wide ? null : picture}
        <span className={styles.line}>
          <StatusIcon status={screenshotStatus(kind, decision)} size={12} decorative />
          {wide ? (
            <span className={styles.name}>{shot.name}</span>
          ) : (
            <ShortName name={lastPart(shot.name)} tail={phone ? 3 : TAIL} />
          )}
        </span>
        {wide && threads > 0 ? (
          <span className={styles.threads}>
            <MessageSquareIcon size={12} />
            {threads}
          </span>
        ) : null}
        {wide ? <span className={styles.badge}>{badge}</span> : null}
        {wide && shot.status !== 'unchanged' ? picture : null}
      </a>
    </li>
  )
})

/** Letters at the end of a short name that always show. */
const TAIL = 8

/**
 * The end of a name in the little room under a footprint. What doesn't fit goes from its middle:
 * "button-01-light" and "button-01-dark" differ at the end, which "button-0…" would cut.
 */
function ShortName({ name, tail }: { name: string; tail: number }) {
  const at = name.length > TAIL + 3 ? name.length - tail : name.length
  return (
    <span className={styles.short}>
      <span className={styles.name}>{name.slice(0, at)}</span>
      {at < name.length ? <span className={styles.tail}>{name.slice(at)}</span> : null}
    </span>
  )
}

const lastPart = (name: string) => name.split('/').at(-1)?.trim() || name

/** Where a screenshot changed; a small picture of it where nothing says that. */
function Mark({ shot, small }: { shot: Build.DiffItem; small: boolean }) {
  const { status } = shot
  if (status === 'added' || status === 'removed' || (status === 'changed' && shot.footprint))
    return (
      <Footprint status={status} footprint={shot.footprint ?? null} size={small ? 'sm' : 'md'} />
    )
  const image = shot.head ?? shot.base
  if (!image || small) return null
  // Nothing can draw a file that isn't an image: an empty frame, not the browser's broken picture.
  if (status === 'failed') return <span className={styles.thumbnail} />
  return (
    <img
      src={fileUrl(image.thumbnail ?? image.sha256)}
      alt=""
      loading="lazy"
      draggable={false}
      className={styles.thumbnail}
    />
  )
}

/** One tick for each screenshot that takes a decision, or for many, their shares of one bar. */
function Ticks({ decisions }: { decisions: readonly ReviewStatus[] }) {
  const ticks =
    decisions.length <= MAX_TICKS
      ? decisions.map((decision, i) => ({ decision, share: 1, key: i }))
      : (['approved', 'rejected', 'pending'] as const)
          .map((decision, key) => ({
            decision,
            share: decisions.filter((d) => d === decision).length,
            key,
          }))
          .filter((t) => t.share > 0)
  return (
    <div className={styles.ticks} aria-hidden="true">
      {ticks.map((t) => (
        <i key={t.key} data-decision={t.decision} style={{ flexGrow: t.share }} />
      ))}
    </div>
  )
}

namespace Card {
  export interface Props {
    shot: Build.DiffItem
    kind: ShotKind
    decision: ReviewStatus
    current: boolean
    position: number
    count: number
    threads: number
    wide: boolean
    phone: boolean
    at: number
    size: number
    links: ShotLinks
    onOpen: (shot: Build.DiffItem, pointer: boolean) => void
  }
}

export namespace Strip {
  export interface Props {
    groups: readonly ShotGroup[]
    selected: Build.DiffItem | undefined
    /** Full names instead of footprints. */
    names: boolean
    onNames: (names: boolean) => void
    phone: boolean
    unchangedOpen: boolean
    onUnchangedOpen: (open: boolean) => void
    /** The build's own review, for screenshots without a decision of theirs. */
    review: ReviewStatus
    progress: { reviewed: number; total: number }
    /** The decision on each screenshot that takes one. */
    decisions: readonly ReviewStatus[]
    /** Comment threads by screenshot name. */
    threads: ReadonlyMap<string, number>
    links: ShotLinks
    /** Must be the same function between renders. */
    onOpen: (shot: Build.DiffItem, pointer: boolean) => void
    /** An arrow key in the strip. */
    onStep: (step: 1 | -1) => void
    menu: (shot: Build.DiffItem) => Menu.Entry[]
  }
}
