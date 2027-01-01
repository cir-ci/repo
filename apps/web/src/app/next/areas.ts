import { currentSection, isBuildPage, isSettingsSection } from '#app/shell-model.ts'
import type { Area, DrawerStore } from '#lib/stores/drawer-store.ts'

/** What the next design's shell decides without a DOM: which area an address is in, and what its drawer does. */

export type { Area }

/** How the shell is laid out: a phone (to 760px), a window too narrow to dock a drawer (to 1023px), or wide. */
export type ShellSize = 'phone' | 'narrow' | 'wide'

export const PHONE_QUERY = '(max-width: 760px)'
export const NARROW_QUERY = '(max-width: 1023.98px)'

export const AREA_LABEL: Record<Area, string> = {
  home: 'Home',
  inbox: 'Inbox',
  reviews: 'Reviews',
  triage: 'Triage',
  insights: 'Insights',
  search: 'Search',
  settings: 'Settings',
}

/** The area an address belongs to. Home holds whatever has no area of its own: projects, builds, baselines, sites, views. */
export function areaOf(pathname: string): Exclude<Area, 'search'> {
  const section = currentSection(pathname)
  if (isSettingsSection(section)) return 'settings'
  if (section === 'inbox' || section === 'reviews' || section === 'insights') return section
  if (section === 'triage' || /^\/workspaces\/[^/]+\/triage\/?$/.test(pathname)) return 'triage'
  return 'home'
}

/** Where the rail leads; without a workspace only Home, Inbox and Settings have a page. */
export function areaPath(area: Exclude<Area, 'search' | 'settings'>, workspace?: string): string {
  if (area === 'home' || (workspace === undefined && area !== 'inbox')) return '/'
  return area === 'inbox' ? '/inbox' : `/workspaces/${encodeURIComponent(workspace ?? '')}/${area}`
}

/**
 * How the drawer shows:
 *
 * - `docked` beside the pane; `closed`: only the rail.
 * - `over` the pane, opened by the person in a narrow window; a press outside closes it.
 * - `peek` over the pane while the pointer rests on the rail or on it.
 * - `sheet` over the page on a phone.
 */
export type DrawerMode = 'docked' | 'closed' | 'over' | 'peek' | 'sheet'

export interface DrawerView {
  mode: DrawerMode
  /** Whose drawer it is: the page's area unless search, a peek or the sheet says otherwise. */
  area: Area
}

export function drawerView(at: {
  size: ShellSize
  pathname: string
  /** The person's choice, kept between visits. */
  open: boolean
  showing: DrawerStore.Showing
}): DrawerView {
  const { size, showing } = at
  const page = areaOf(at.pathname)
  if (size === 'phone')
    return showing.sheet ? { mode: 'sheet', area: showing.sheet } : { mode: 'closed', area: page }
  const area = showing.peek ?? (showing.search ? 'search' : page)
  const docked =
    size === 'wide' && (showing.search || (isBuildPage(at.pathname) ? showing.buildOpen : at.open))
  if (docked) return { mode: 'docked', area: showing.search ? 'search' : page }
  if (showing.peek) return { mode: 'peek', area }
  if (size === 'narrow' && (showing.over || showing.search)) return { mode: 'over', area }
  return { mode: 'closed', area }
}
