import { type RefObject, useLayoutEffect, useRef, useState } from 'react'

import { buildAt, type Placed, rowTop, type View } from './layout.ts'

/** How far past the window rows are drawn, so a scroll step finds them there. */
const OVERSCAN = 600
/** How far the page scrolls before the drawn part moves with it. */
const STEP = OVERSCAN / 2

/** The pane: what scrolls a page of the next design. */
const scroller = () => document.getElementById('content')

/** How far the list's top is from the top of what scrolls. */
const offsetIn = (list: HTMLElement, main: HTMLElement): number =>
  list.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop

const viewOf = (main: HTMLElement, list: HTMLElement): View => {
  const top = main.scrollTop - offsetIn(list, main)
  return { top: top - OVERSCAN, bottom: top + main.clientHeight + OVERSCAN }
}

/** The drawn part after a scroll: the one before, unless the page went a good way from it. */
const movedTo = (next: View) => (was: View) =>
  Math.abs(was.top - next.top) < STEP && Math.abs(was.bottom - next.bottom) < STEP ? was : next

/** The first build in the window, and where its row is. */
function anchorAt(
  { placed, row }: { placed: readonly Placed[]; row: number },
  main: HTMLElement,
  list: HTMLElement,
): { id: string; top: number } | undefined {
  const id = buildAt(placed, main.scrollTop - offsetIn(list, main), row)
  const top = id === undefined ? undefined : rowTop(placed, id, row)
  return id === undefined || top === undefined ? undefined : { id, top }
}

/**
 * The part of a long list to draw, with some room around the window. It changes only once the page
 * has scrolled a good way, so most frames of a scroll draw nothing new. When builds come or go above
 * the window, the page stays at the build it was at; another list (`scope`) starts at its top.
 */
export function useListView(
  root: RefObject<HTMLDivElement | null>,
  { placed, row, scope, stale }: useListView.Options,
): useListView.Result {
  const [view, setView] = useState<View>({ top: 0, bottom: 1400 })
  /** The first build in the window, and where its row was. */
  const anchor = useRef<{ id: string; top: number }>(undefined)
  const now = useRef({ placed, row })
  const drawnScope = useRef(scope)

  useLayoutEffect(() => {
    now.current = { placed, row }
    const main = scroller()
    const list = root.current
    if (!main || !list) return
    const begins = offsetIn(list, main)
    if (!stale && drawnScope.current !== scope) {
      drawnScope.current = scope
      main.scrollTop = Math.min(main.scrollTop, begins)
    } else if (anchor.current && main.scrollTop > begins) {
      const top = rowTop(placed, anchor.current.id, row)
      if (top !== undefined && top !== anchor.current.top) {
        main.scrollTop += top - anchor.current.top
        // Before the next frame, which would show the place the rows were in.
        setView(movedTo(viewOf(main, list)))
      }
    }
    anchor.current = anchorAt(now.current, main, list)
  }, [placed, row, scope, stale, root])

  // The list isn't there while it loads: the window is read from when it is.
  const present = placed.length > 0
  useLayoutEffect(() => {
    const main = scroller()
    const list = root.current
    if (!present || !main || !list) return undefined
    const read = () => setView(movedTo(viewOf(main, list)))
    const scrolled = () => {
      read()
      anchor.current = anchorAt(now.current, main, list)
    }
    read()
    main.addEventListener('scroll', scrolled, { passive: true })
    const resized = new ResizeObserver(read)
    resized.observe(main)
    return () => {
      main.removeEventListener('scroll', scrolled)
      resized.disconnect()
    }
  }, [present, root])

  return {
    view,
    keepInView: (top) => {
      const main = scroller()
      const list = root.current
      if (!main || !list) return
      const at = offsetIn(list, main) + top
      if (main.scrollTop > at) main.scrollTop = at
      anchor.current = undefined
    },
  }
}

export namespace useListView {
  export interface Options {
    placed: readonly Placed[]
    /** A row's height. */
    row: number
    /** What the list shows; a new value starts at the top. */
    scope: string
    /** The list before the one asked for is still shown. */
    stale: boolean
  }
  export interface Result {
    view: View
    /** Scrolls back to this place of the list when the page is past it (a group that folds). */
    keepInView: (top: number) => void
  }
}
