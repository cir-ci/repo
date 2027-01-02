import type { Build } from '@circi/api'
import { type RefObject, useEffect, useState } from 'react'

import { useStable } from '#lib/use-stable.ts'

import { type Box, isInView, piecesOf, seenKey, type Size, viewOn } from './stage-model.ts'

/**
 * How long something is on screen before it was looked at, and before A acts on it. Nobody
 * reacts to a new picture faster than in about a quarter of a second, so an earlier press was meant
 * for the screenshot before it (a double press), and a held J only passes by.
 */
export const LOOK_MS = 300

/**
 * What the person has looked at: which changed areas of which screenshots were on screen for a
 * moment, with the exact images that were shown. All that fits on the stage is on screen at once; a
 * long or enlarged screenshot is looked at by scrolling.
 */
export function useLooked(
  shot: Build.DiffItem | undefined,
  { stageRef, inSight, canvas, scale, scrolls, mode }: useLooked.Options,
): useLooked.Result {
  const key = shot && seenKey(shot)
  const [looked, setLooked] = useState<ReadonlyMap<string, Looked>>(new Map())
  const [visit, setVisit] = useState<Visit>({ key, arrived: false, steady: false })
  // Coming back to a screenshot is another visit.
  if (visit.key !== key) setVisit({ key, arrived: false, steady: false })

  useEffect(() => {
    if (key === undefined) return undefined
    const timer = setTimeout(
      () => setVisit((was) => (was.key === key ? { ...was, arrived: true } : was)),
      LOOK_MS,
    )
    return () => clearTimeout(timer)
  }, [key])

  const covered = useLayerOver(stageRef)
  const looking = inSight && !covered
  const pieces = shot ? piecesOf(shot, canvas) : []
  /** The pieces that show now, by their place in `pieces`. */
  const showing = (): number[] => {
    const view = scrolls ? viewOf(stageRef.current, scale) : undefined
    return pieces.flatMap((piece, i) => (!view || isInView(piece, view) ? [i] : []))
  }
  const add = (found: readonly number[]) => {
    if (key === undefined) return
    setLooked((was) => {
      const before = was.get(key)?.pieces ?? NONE
      if (found.every((i) => before.has(i)) && was.has(key)) return was
      const now = new Set([...before, ...found])
      return new Map(was).set(key, { pieces: now, all: now.size >= pieces.length })
    })
  }
  const watch = useStable((since: Map<number, number>) => {
    const now = performance.now()
    const shown = new Set(showing())
    for (const i of since.keys()) if (!shown.has(i)) since.delete(i)
    for (const i of shown) if (!since.has(i)) since.set(i, now)
    add([...since].flatMap(([i, from]) => (now - from >= LOOK_MS - 1 ? [i] : [])))
  })
  useEffect(() => {
    const stage = stageRef.current
    if (!looking || !stage || key === undefined) return undefined
    const since = new Map<number, number>()
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = () => {
      watch(since)
      clearTimeout(timer)
      timer = setTimeout(() => watch(since), LOOK_MS)
    }
    look()
    stage.addEventListener('scroll', look, { capture: true, passive: true })
    const steady = setTimeout(
      () => setVisit((was) => (was.key === key ? { ...was, steady: true } : was)),
      LOOK_MS,
    )
    return () => {
      clearTimeout(timer)
      clearTimeout(steady)
      stage.removeEventListener('scroll', look, { capture: true })
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- each of these draws other pieces
  }, [looking, key, scale, scrolls, mode, canvas.width, canvas.height, stageRef, watch])

  const entry = key === undefined ? undefined : looked.get(key)
  const here = visit.key === key
  return {
    hasSeen: (d) => looked.get(seenKey(d))?.all === true,
    hasBegun: (d) => (looked.get(seenKey(d))?.pieces.size ?? 0) > 0,
    arrived: here && visit.arrived,
    steady: here && visit.steady,
    goOn: () => {
      const left = pieces.filter((_, i) => !entry?.pieces.has(i))
      const view = viewOf(stageRef.current, scale)
      const to = view && viewOn(left, view, view)
      if (to) scrollStage(stageRef.current, to, scale)
    },
  }
}

interface Looked {
  pieces: ReadonlySet<number>
  /** Every one of them. */
  all: boolean
}
interface Visit {
  key: string | undefined
  /** It has been the one on the stage for a moment, loaded or not. */
  arrived: boolean
  /** It has been in sight for a moment. */
  steady: boolean
}
const NONE: ReadonlySet<number> = new Set()

const viewport = (stage: HTMLElement | null) =>
  stage?.querySelector<HTMLElement>('[data-viewport]') ?? null

/** The part of the canvas that shows, in its px. */
export function viewOf(stage: HTMLElement | null, scale: number): Box | undefined {
  const el = viewport(stage)
  if (!el) return undefined
  return {
    x: el.scrollLeft / scale,
    y: el.scrollTop / scale,
    width: el.clientWidth / scale,
    height: el.clientHeight / scale,
  }
}

export function scrollStage(
  stage: HTMLElement | null,
  to: Pick<Box, 'x' | 'y'>,
  scale: number,
): void {
  for (const el of stage?.querySelectorAll<HTMLElement>('[data-viewport]') ?? [])
    el.scrollTo(to.x * scale, to.y * scale)
}

const LAYERS = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]'

/** Whether a dialog, a menu or a sheet is open over the page: they are drawn beside it in the body. */
function useLayerOver(stageRef: RefObject<HTMLElement | null>): boolean {
  const [over, setOver] = useState(false)
  useEffect(() => {
    const read = () => {
      const stage = stageRef.current
      setOver(
        stage !== null &&
          [...document.body.children].some(
            (el) =>
              !el.contains(stage) && (el.matches(LAYERS) || el.querySelector(LAYERS) !== null),
          ),
      )
    }
    read()
    const observer = new MutationObserver(read)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [stageRef])
  return over
}

export namespace useLooked {
  export interface Options {
    stageRef: RefObject<HTMLElement | null>
    /** Its images are loaded and nothing of the page lies over them (`sightOf`). */
    inSight: boolean
    canvas: Size
    scale: number
    /** It doesn't fit the stage. */
    scrolls: boolean
    /** How the two are compared: each way draws them anew. */
    mode: string
  }
  export interface Result {
    /** All that changed in it was on screen. */
    hasSeen: (shot: Build.DiffItem) => boolean
    /** Something that changed in it was. */
    hasBegun: (shot: Build.DiffItem) => boolean
    /** The screenshot has been on the stage for a moment: A may speak about it. */
    arrived: boolean
    /** It has been in sight for a moment: A acts on it. */
    steady: boolean
    /** Scrolls to the next change that wasn't on screen yet. */
    goOn: () => void
  }
}
