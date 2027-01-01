import { useAnnounce } from '@circi/ui'
import { useRouterState } from '@tanstack/react-router'
import { useSyncExternalStore } from 'react'

import { isBuildPage } from '#app/shell-model.ts'
import { type Area, useDrawerPrefs, useDrawerStore } from '#lib/stores/drawer-store.ts'

import {
  areaOf,
  type DrawerView,
  drawerView,
  NARROW_QUERY,
  PHONE_QUERY,
  type ShellSize,
} from './areas.ts'

const readSize = (): ShellSize =>
  window.matchMedia(PHONE_QUERY).matches
    ? 'phone'
    : window.matchMedia(NARROW_QUERY).matches
      ? 'narrow'
      : 'wide'

function subscribeSize(onChange: () => void): () => void {
  const queries = [PHONE_QUERY, NARROW_QUERY].map((q) => window.matchMedia(q))
  for (const q of queries) q.addEventListener('change', onChange)
  return () => {
    for (const q of queries) q.removeEventListener('change', onChange)
  }
}

/** The shell's layout. Today's pages keep `usePhone()` (to 819px) until they are restyled. */
export const useShellSize = (): ShellSize =>
  useSyncExternalStore(subscribeSize, readSize, () => 'wide')

/** Marks the drawer, its opener in the page header, and the rail, for focus and for presses outside. */
export const DRAWER_ATTRIBUTE = 'data-drawer'
export const DRAWER_TOGGLE_ATTRIBUTE = 'data-drawer-toggle'
export const RAIL_ATTRIBUTE = 'data-rail'

/** Focus something once the change that shows it is drawn. */
export function focusSoon(selector: string): void {
  requestAnimationFrame(() => {
    const all = document.querySelectorAll<HTMLElement>(selector)
    const shown = [...all].find((el) => el.getClientRects().length > 0)
    shown?.focus({ preventScroll: true })
  })
}

const TITLE = `[${DRAWER_ATTRIBUTE}] h2`
const TOGGLE = `[${DRAWER_TOGGLE_ATTRIBUTE}]`

/** The drawer as it shows now, and everything that changes it. */
export function useDrawer(): useDrawer.Result {
  const announce = useAnnounce()
  const size = useShellSize()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const prefs = useDrawerPrefs()
  const store = useDrawerStore()
  const view = drawerView({ size, pathname, open: prefs.open, showing: store })
  const shown = view.mode !== 'closed'

  const say = (open: boolean) => announce(open ? 'Drawer open' : 'Drawer closed')

  const openSheet = (area: Area) => {
    store.show({ sheet: area })
    focusSoon(area === 'search' ? `[${DRAWER_ATTRIBUTE}] input` : TITLE)
  }
  const closeSheet = () => {
    const was = store.sheet
    store.show({ sheet: undefined })
    // Back to the bar's item; what the bar doesn't show (Insights, Search, Settings) came from More.
    if (was) focusSoon(`[${RAIL_ATTRIBUTE}] [data-area="${was}"], [${RAIL_ATTRIBUTE}] [data-more]`)
  }

  const toggle = (next?: boolean) => {
    if (size === 'phone') {
      if (next ?? !store.sheet) openSheet(areaOf(pathname))
      else closeSheet()
      return
    }
    if (size === 'narrow') {
      const open = next ?? !(store.over || store.search)
      store.show({ over: open, search: false, peek: undefined })
      focusSoon(open ? TITLE : TOGGLE)
      say(open)
      return
    }
    const open = next ?? view.mode !== 'docked'
    const inside = Boolean(document.activeElement?.closest(`[${DRAWER_ATTRIBUTE}]`))
    if (isBuildPage(pathname)) store.show({ buildOpen: open })
    else if (!store.search) store.setOpen(open)
    store.show({ search: false, peek: undefined })
    // Closing search leaves the area's own drawer as the person had it.
    const left = store.search && !open ? !isBuildPage(pathname) && prefs.open : open
    if (inside && !left) focusSoon(TOGGLE)
    say(left)
  }

  const search = (on: boolean) => {
    if (size === 'phone') {
      if (on) openSheet('search')
      else closeSheet()
      return
    }
    store.show({ search: on, peek: undefined, over: false })
    focusSoon(on ? `[${DRAWER_ATTRIBUTE}] input` : TOGGLE)
  }

  return {
    ...view,
    size,
    shown,
    width: prefs.width,
    page: areaOf(pathname),
    searching: size === 'phone' ? store.sheet === 'search' : store.search,
    toggle,
    search,
    openSheet,
    closeSheet,
  }
}

export namespace useDrawer {
  export interface Result extends DrawerView {
    size: ShellSize
    shown: boolean
    width: number
    /** The area of the page, whatever the drawer shows. */
    page: Exclude<Area, 'search'>
    searching: boolean
    /** Opens or closes it (what `[` does); a phone gets the area's sheet. */
    toggle: (open?: boolean) => void
    search: (on: boolean) => void
    openSheet: (area: Area) => void
    closeSheet: () => void
  }
}
