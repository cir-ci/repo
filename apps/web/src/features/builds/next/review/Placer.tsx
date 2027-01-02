import { Button, IconButton, Kbd, MinusIcon, PlusIcon, useAnnounce } from '@circi/ui'
import { type KeyboardEvent, type MouseEvent, type PointerEvent, useEffect, useRef } from 'react'

import { regionStyle } from '#features/regions/geometry.ts'
import { useShortcutStore } from '#lib/stores/shortcut-store.ts'

import {
  growPlaced,
  kept,
  nudgePlaced,
  type Placed,
  placedRegion,
  placedText,
  type Size,
} from './stage-model.ts'

import styles from './Placer.module.css'

const GROW = 1.2
/** A short pause before a move is read out, so a held arrow key says where it ended. */
const SAY_MS = 350
const HELP = 'Arrow keys move it, Shift and arrow keys resize it, Enter places it, Escape cancels.'

/** A region placed without drawing it (the keyboard, a finger, single clicks), and what ends it. */
export interface Placing {
  what: 'comment' | 'ignore'
  box: Placed
  image: Size
  onChange: (box: Placed) => void
  /** A click (or tap) on the image puts the box there. */
  onTap: (event: MouseEvent<HTMLElement>, image: HTMLElement) => void
  onPlace: () => void
  onCancel: () => void
}

function onKey(event: KeyboardEvent, placing: Placing, inBox: boolean): void {
  if (event.key === 'Escape') {
    useShortcutStore.getState().noteEscape()
    placing.onCancel()
  } else if (!inBox || event.metaKey || event.ctrlKey) return
  else if (event.key === 'Enter') placing.onPlace()
  else if (event.key === '+' || event.key === '=')
    placing.onChange(growPlaced(placing.box, GROW, placing.image))
  else if (event.key === '-') placing.onChange(growPlaced(placing.box, 1 / GROW, placing.image))
  else {
    const options = { resize: event.shiftKey, fine: event.altKey }
    const next = nudgePlaced(placing.box, event.key, options, placing.image)
    if (next) placing.onChange(next)
    else if (event.key === 'Tab') return
    else if (event.key.length === 1) useShortcutStore.getState().noteTyped(event.timeStamp)
  }
  // While the box has the focus no key may decide about the screenshot under it.
  event.preventDefault()
  event.stopPropagation()
}

/** The box on the image: it moves with the arrows and a drag, and its corner resizes it. */
export function PlacerBox({ placing, image }: PlacerBox.Props) {
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; scale: number; box: Placed; resize: boolean }>(null)
  const announce = useAnnounce()
  useEffect(() => {
    ref.current?.focus({ preventScroll: true })
    ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [])
  const text = placedText(placing.box)
  const first = useRef(text)
  useEffect(() => {
    if (first.current === text) return undefined
    const timer = setTimeout(() => announce(text), SAY_MS)
    return () => clearTimeout(timer)
  }, [text, announce])

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    event.stopPropagation()
    const shown = event.currentTarget.parentElement?.getBoundingClientRect().width ?? image.width
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      scale: image.width / shown,
      box: placing.box,
      resize: event.target instanceof Element && event.target.closest('[data-corner]') !== null,
    }
  }
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const from = drag.current
    if (!from) return
    const dx = (event.clientX - from.x) * from.scale
    const dy = (event.clientY - from.y) * from.scale
    const { box } = from
    placing.onChange(
      kept(
        from.resize
          ? {
              ...box,
              width: Math.min(image.width - box.x, box.width + dx),
              height: Math.min(image.height - box.y, box.height + dy),
            }
          : { ...box, x: box.x + dx, y: box.y + dy },
        image,
      ),
    )
  }
  const end = () => {
    drag.current = null
  }
  return (
    // A box that takes the arrow keys, described by its name.
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
    <div
      ref={ref}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      role="group"
      aria-label={`Region. ${HELP}`}
      className={styles.box}
      style={regionStyle(placedRegion(placing.box, image))}
      onKeyDown={(event) => onKey(event, placing, true)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onClick={(event) => event.stopPropagation()}
    >
      <i data-corner="" className={styles.corner} />
    </div>
  )
}

/** In place of the dock while a region is being placed. */
export function PlacerBar({ placing }: { placing: Placing }) {
  return (
    // The buttons in it take the keys; Escape cancels from any of them.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      role="group"
      aria-label="Place a region"
      className={styles.bar}
      onKeyDown={(event) => onKey(event, placing, false)}
    >
      <span className={styles.text}>
        <b>{placedText(placing.box)}</b>
        <span className={styles.keys} aria-hidden="true">
          <Kbd>←↑↓→</Kbd> move <Kbd>⇧</Kbd> resize
        </span>
        <span className={styles.touch}>Drag the box, or tap where it goes</span>
      </span>
      <span className={styles.size}>
        <IconButton
          label="Smaller"
          onClick={() => placing.onChange(growPlaced(placing.box, 1 / GROW, placing.image))}
        >
          <MinusIcon />
        </IconButton>
        <IconButton
          label="Larger"
          onClick={() => placing.onChange(growPlaced(placing.box, GROW, placing.image))}
        >
          <PlusIcon />
        </IconButton>
      </span>
      <Button variant="ghost" onClick={placing.onCancel}>
        Cancel <Kbd>Esc</Kbd>
      </Button>
      <Button variant="primary" onClick={placing.onPlace}>
        {placing.what === 'comment' ? 'Comment here' : 'Ignore this'} <Kbd>↵</Kbd>
      </Button>
    </div>
  )
}

export namespace PlacerBox {
  export interface Props {
    placing: Placing
    image: Size
  }
}
