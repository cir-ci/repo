import { PaneFrame, PanelNotices, ResizeHandle } from '@circi/ui'
import { useRouterState } from '@tanstack/react-router'
import {
  type ComponentType,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import { ShortcutLayer } from '#app/ShortcutLayer.tsx'
import { SearchDrawer } from '#features/command/SearchDrawer.tsx'
import { InboxDrawer } from '#features/inbox/InboxDrawer.tsx'
import { InsightsDrawer } from '#features/insights/InsightsDrawer.tsx'
import { ReviewsDrawer } from '#features/reviews/ReviewsDrawer.tsx'
import { HomeDrawer } from '#features/sidebar/HomeDrawer.tsx'
import { SettingsDrawer } from '#features/sidebar/SettingsDrawer.tsx'
import { TriageDrawer } from '#features/triage/TriageDrawer.tsx'
import type { SessionUser } from '#lib/auth-client.ts'
import { type HeaderEnds, HeaderEndsContext } from '#lib/header-ends.ts'
import { isEditable, useShortcutHandlers } from '#lib/shortcuts.ts'
import { type Area, DRAWER_WIDTH, useDrawerStore } from '#lib/stores/drawer-store.ts'
import { isPlainClick } from '#lib/use-client-link.ts'

import { AREA_LABEL, areaOf } from './areas.ts'
import { CopyLinkButton, DrawerToggle } from './DrawerToggle.tsx'
import { Rail } from './Rail.tsx'
import {
  DRAWER_ATTRIBUTE,
  DRAWER_TOGGLE_ATTRIBUTE,
  focusSoon,
  RAIL_ATTRIBUTE,
  useDrawer,
} from './use-drawer.ts'

import styles from './NextFrame.module.css'

/** The drawer of each area. To add one: an `Area`, its rail item, and its component here. */
const DRAWERS: Record<Area, ComponentType> = {
  home: HomeDrawer,
  inbox: InboxDrawer,
  reviews: ReviewsDrawer,
  triage: TriageDrawer,
  insights: InsightsDrawer,
  search: SearchDrawer,
  settings: SettingsDrawer,
}

const HEADER_ENDS: HeaderEnds = { start: <DrawerToggle />, end: <CopyLinkButton /> }

/** How long the pointer rests before the drawer peeks, moves to another area, and goes. */
const PEEK_MS = { open: 160, move: 60, close: 220 } as const
/** As long as the drawer takes to slide away (`--circi-motion-move`), and a little. */
const SLIDE_MS = 200

/** Whatever lies over the shell and takes the keys and presses for itself. */
// The phone's sheet is a dialog too, but it is the shell's own.
const POPUPS =
  '[role="dialog"]:not([data-drawer]), [role="alertdialog"], [role="menu"], [role="listbox"]'
const overlaid = () => document.querySelector(POPUPS) !== null

/**
 * The next design's shell around every page: the rail, the open area's drawer, and the pane with
 * the page. The pages and their addresses are the ones of today.
 */
export function NextFrame({ user, notices, children }: NextFrame.Props) {
  const setUser = useDrawerStore((s) => s.setUser)
  const show = useDrawerStore((s) => s.show)
  const setWidth = useDrawerStore((s) => s.setWidth)
  const setOpen = useDrawerStore((s) => s.setOpen)
  // Before the first paint, so a remembered width or a closed drawer never flashes the default.
  useLayoutEffect(() => setUser(user.id), [setUser, user.id])
  const drawer = useDrawer()
  const { mode, area, shown } = drawer
  const present = usePresent(shown, SLIDE_MS)
  const Drawer = DRAWERS[area]
  const sheet = mode === 'sheet'

  useAfterNavigation()
  useShortcutHandlers({
    toggleSidebar: () => drawer.toggle(),
    toggleDrawer: () => drawer.toggle(),
  })
  const peek = usePeek(mode)
  const searching = mode === 'docked' && drawer.searching
  useEscape(sheet || mode === 'over' || mode === 'peek' || searching, () => {
    if (mode === 'sheet') drawer.closeSheet()
    else if (mode === 'over') drawer.toggle(false)
    else if (mode === 'peek') show({ peek: undefined })
    else drawer.search(false)
  })
  useOutsidePress(mode === 'over', () => show({ over: false, search: false, peek: undefined }))

  const width: CSSProperties & Record<'--drawer-width', string> = {
    '--drawer-width': `${drawer.width}px`,
  }
  // A link in a drawer that lies over the page has done its work: the page is what to see now.
  const onClick = (event: MouseEvent<HTMLElement>) => {
    if (mode === 'docked' || !isPlainClick(event)) return
    if (!(event.target instanceof Element) || !event.target.closest('a[href]')) return
    show({ over: false, search: false, peek: undefined, sheet: undefined })
    focusSoon('#content')
  }

  return (
    <div className={styles.root} data-mode={mode}>
      <Rail user={user} onHover={peek.onRail} />
      {/* The links inside are what is pressed; this only hears of it. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events */}
      <aside
        aria-label={`${AREA_LABEL[area]} drawer`}
        // On a phone it is a layer over the page, which is inert meanwhile.
        {...(sheet ? { role: 'dialog', 'aria-modal': true } : {})}
        className={styles.drawer}
        style={width}
        inert={!shown}
        {...{ [DRAWER_ATTRIBUTE]: area }}
        onClick={onClick}
        onPointerEnter={peek.onDrawer}
        onPointerLeave={peek.onLeave}
      >
        {present ? <Drawer key={area} /> : null}
        {mode === 'docked' ? (
          <ResizeHandle
            label="Resize the drawer"
            className={styles.grip}
            value={drawer.width}
            min={DRAWER_WIDTH.min}
            max={DRAWER_WIDTH.max}
            defaultValue={DRAWER_WIDTH.default}
            collapseAt={DRAWER_WIDTH.close}
            cssVar="--drawer-width"
            onValueChange={setWidth}
            onCollapse={() => drawer.toggle(false)}
          />
        ) : null}
      </aside>
      {sheet ? (
        // Close and Escape do the same for the keyboard.
        // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
        <div className={styles.scrim} onClick={drawer.closeSheet} data-scrim="" />
      ) : null}
      {/* Under a drawer that lies over it the page is out of reach: Tab stays with what shows. */}
      <PaneFrame inert={sheet || mode === 'over'}>
        <HeaderEndsContext value={HEADER_ENDS}>
          <PanelNotices notices={notices}>
            <ShortcutLayer onGo={() => (drawer.size === 'wide' ? setOpen(true) : undefined)}>
              {children}
            </ShortcutLayer>
          </PanelNotices>
        </HeaderEndsContext>
      </PaneFrame>
    </div>
  )
}

/** `value`, staying true for `ms` after it turns false: what slides away keeps its content. */
function usePresent(value: boolean, ms: number): boolean {
  const [present, setPresent] = useState(value)
  if (value && !present) setPresent(true)
  useEffect(() => {
    if (value) return undefined
    const timer = setTimeout(() => setPresent(false), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return present
}

/**
 * Another page: whatever lay over the last one goes, a build's own drawer with it, and the keyboard
 * starts in the page unless it is at work there or in the drawer.
 */
function useAfterNavigation() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const show = useDrawerStore((s) => s.show)
  const before = useRef(pathname)
  useEffect(() => {
    if (before.current === pathname) return
    before.current = pathname
    const { sheet } = useDrawerStore.getState()
    show({
      peek: undefined,
      buildOpen: false,
      over:
        sheet === undefined && areaOf(pathname) === 'settings' && useDrawerStore.getState().over,
      search: false,
      // More opens Insights and Settings together with their sheet.
      ...(sheet === 'insights' || sheet === 'settings' ? {} : { sheet: undefined }),
    })
    const at = document.activeElement
    if (!at?.closest(`[data-panel], [${DRAWER_ATTRIBUTE}], ${POPUPS}`)) focusSoon('#content')
  }, [pathname, show])
}

/** The closed drawer shows while the pointer rests on the rail or on the drawer itself. */
function usePeek(mode: string) {
  const show = useDrawerStore((s) => s.show)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const later = (ms: number, run: () => void) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(run, ms)
  }
  const leave = () => {
    if (mode !== 'peek') clearTimeout(timer.current)
    else
      later(PEEK_MS.close, () => {
        // A menu opened from the peek keeps it until the pointer comes and goes again.
        if (!overlaid()) show({ peek: undefined })
      })
  }
  return {
    onRail: (area: Area | undefined) => {
      if (area === undefined) {
        leave()
        return
      }
      if (mode !== 'closed' && mode !== 'peek') return
      later(mode === 'peek' ? PEEK_MS.move : PEEK_MS.open, () => {
        if (!overlaid()) show({ peek: area })
      })
    },
    onDrawer: () => clearTimeout(timer.current),
    onLeave: leave,
  }
}

/** Escape closes what lies over the page, unless something above it (a menu, a field with text) takes the key. */
function useEscape(on: boolean, close: () => void) {
  const latest = useRef(close)
  useEffect(() => {
    latest.current = close
  })
  useEffect(() => {
    if (!on) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || overlaid()) return
      const at = event.target instanceof Element ? event.target : null
      if (at && isEditable(at) && !at.closest(`[${DRAWER_ATTRIBUTE}]`)) return
      event.preventDefault()
      latest.current()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [on])
}

const INSIDE = `[${DRAWER_ATTRIBUTE}], [${RAIL_ATTRIBUTE}], [${DRAWER_TOGGLE_ATTRIBUTE}], ${POPUPS}, [role="status"], [role="alert"]`

function eat(click: Event) {
  click.preventDefault()
  click.stopPropagation()
}

/** A press outside the open drawer only closes it: the click that follows does nothing else. */
function useOutsidePress(on: boolean, close: () => void) {
  const latest = useRef(close)
  useEffect(() => {
    latest.current = close
  })
  useEffect(() => {
    if (!on) return undefined
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element) || event.target.closest(INSIDE)) return
      latest.current()
      window.addEventListener('click', eat, { capture: true, once: true })
      setTimeout(() => window.removeEventListener('click', eat, { capture: true }), 600)
    }
    document.addEventListener('pointerdown', onPointerDown, { capture: true })
    return () => document.removeEventListener('pointerdown', onPointerDown, { capture: true })
  }, [on])
}

export namespace NextFrame {
  export interface Props {
    user: SessionUser
    /** What shows under each page's header (an invitation, a moved address). */
    notices: ReactNode
    /** The page. */
    children: ReactNode
  }
}
