import {
  Avatar,
  HomeIcon,
  type IconProps,
  InboxIcon,
  ChartNoAxesColumnIcon,
  Kbd,
  Menu,
  MenuIcon,
  MoonIcon,
  ReviewsAreaIcon,
  SearchIcon,
  SlidersIcon,
  SunIcon,
  Tooltip,
  TriageIcon,
  useColorScheme,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { type ComponentType, type MouseEvent, type ReactElement, useState } from 'react'

import { useMoreMenuItems } from '#app/PhoneMore.tsx'
import { isBuildPage, workspaceSettingsPath } from '#app/shell-model.ts'
import mark from '#features/auth/mark.svg'
import { UserMenu } from '#features/auth/UserMenu.tsx'
import { capabilitiesQuery, projectsQuery } from '#features/projects/api/index.ts'
import { useSidebarModel } from '#features/sidebar/api.ts'
import { useSwitchWorkspace } from '#features/sidebar/use-switch-workspace.ts'
import { useWorkspaces } from '#features/sidebar/use-workspaces.ts'
import { WorkspaceSwitcher } from '#features/sidebar/WorkspaceSwitcher.tsx'
import type { SessionUser } from '#lib/auth-client.ts'
import { type Area, useDrawerStore } from '#lib/stores/drawer-store.ts'
import { useOverlayStore } from '#lib/stores/overlay-store.ts'
import { useChosenWorkspace } from '#lib/stores/workspace-store.ts'
import { isPlainClick } from '#lib/use-client-link.ts'

import { AREA_LABEL, areaPath } from './areas.ts'
import { RAIL_ATTRIBUTE, useDrawer } from './use-drawer.ts'

import styles from './Rail.module.css'

const ICON: Record<Area, ComponentType<IconProps>> = {
  home: HomeIcon,
  inbox: InboxIcon,
  reviews: ReviewsAreaIcon,
  triage: TriageIcon,
  insights: ChartNoAxesColumnIcon,
  search: SearchIcon,
  settings: SlidersIcon,
}

const KEYS: Partial<Record<Area, string>> = {
  home: 'G P',
  inbox: 'G I',
  reviews: 'G R',
  triage: 'G T',
  settings: 'G S',
}

const TOP = ['home', 'inbox', 'reviews', 'triage', 'insights'] as const
const BAR = ['home', 'inbox', 'reviews', 'triage'] as const

/** What a workspace has: without one these have no page. */
const OF_WORKSPACE: ReadonlySet<Area> = new Set(['reviews', 'triage', 'insights'])

/** "Inbox, 7 unread". */
const labelOf = (area: Area, unread: number | undefined) =>
  unread === undefined ? AREA_LABEL[area] : `${AREA_LABEL[area]}, ${unread} unread`

/** "99+" past two digits, so the badge stays on its icon. */
const badge = (n: number) => (n > 99 ? '99+' : String(n))

/**
 * The next design's main navigation: 52px of icons, one per area, each with its own drawer. An
 * area that isn't open is a link to its page; the open one opens and closes its drawer. The
 * workspace's menu is at the top; the theme, Settings and the account at the bottom. On a phone it
 * is the bar at the bottom, where each item opens its area's drawer as a sheet and More has the rest.
 */
export function Rail({ user, onHover }: Rail.Props) {
  const drawer = useDrawer()
  const navigate = useNavigate()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const setOpen = useDrawerStore((s) => s.setOpen)
  const show = useDrawerStore((s) => s.show)
  const { workspace } = useWorkspaces(useChosenWorkspace())
  const { data: model } = useSidebarModel(workspace?.slug)
  const { data: caps } = useQuery(capabilitiesQuery())
  const { data: overview } = useQuery(projectsQuery())
  // Only once both lists are in: until then there may be a workspace, and nothing should jump.
  const homeless = workspace === undefined && overview !== undefined && caps !== undefined
  const has = (area: Area) => !homeless || !OF_WORKSPACE.has(area)
  const unread = model?.inboxUnread ?? 0

  const pathOf = (area: Exclude<Area, 'search'>) =>
    area === 'settings'
      ? workspace
        ? workspaceSettingsPath(workspace.slug, model?.canManage, caps?.instanceAdmin)
        : '/account/profile'
      : areaPath(area, workspace?.slug)

  const choose = (area: Exclude<Area, 'search'>) => (event: MouseEvent<HTMLElement>) => {
    // A new tab or window keeps the link.
    if (!isPlainClick(event)) return
    event.preventDefault()
    if (area === drawer.page && !isBuildPage(pathname)) {
      if (drawer.searching) show({ search: false })
      else drawer.toggle()
      return
    }
    show({ search: false, peek: undefined, over: drawer.size === 'narrow' && area === 'settings' })
    // An area opens with its drawer; Home only when that is where a build was left for.
    if (drawer.size === 'wide' && (area !== 'home' || isBuildPage(pathname))) setOpen(true)
    void navigate({ href: pathOf(area) })
  }

  if (drawer.size === 'phone') return <Bar unread={unread} pathOf={pathOf} has={has} />

  const item = (area: Exclude<Area, 'search'>) => {
    const Icon = ICON[area]
    const count = area === 'inbox' && unread > 0 ? unread : undefined
    return (
      <Tip
        key={area}
        label={AREA_LABEL[area]}
        {...(KEYS[area] ? { keys: KEYS[area] } : {})}
        off={drawer.mode === 'peek'}
      >
        <a
          href={pathOf(area)}
          className={styles.item}
          data-area={area}
          aria-current={drawer.page === area && !drawer.searching ? 'page' : undefined}
          aria-label={labelOf(area, count)}
          onClick={choose(area)}
        >
          <Icon size={18} strokeWidth={2} />
          {count === undefined ? null : (
            <span className={styles.badge} aria-hidden="true">
              {badge(count)}
            </span>
          )}
        </a>
      </Tip>
    )
  }

  return (
    <nav
      aria-label="Main"
      className={styles.rail}
      {...{ [RAIL_ATTRIBUTE]: '' }}
      onPointerOver={(event) => {
        if (event.pointerType === 'touch' || !(event.target instanceof Element)) return
        const area = event.target.closest<HTMLElement>('[data-area]')?.dataset['area']
        const over = area === undefined ? undefined : toArea(area)
        if (over) onHover(over)
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== 'touch') onHover(undefined)
      }}
    >
      <WorkspaceButton off={drawer.mode === 'peek'} />
      {TOP.filter(has).map(item)}
      <Tip label="Search" off={drawer.mode === 'peek'}>
        <button
          type="button"
          className={styles.item}
          data-area="search"
          aria-label="Search"
          aria-pressed={drawer.searching}
          onClick={() => drawer.search(!drawer.searching)}
        >
          <SearchIcon size={18} strokeWidth={2} />
        </button>
      </Tip>
      <span className={styles.grow} />
      <ThemeButton off={drawer.mode === 'peek'} />
      {item('settings')}
      <UserMenu
        user={user}
        side="right"
        trigger={
          <button
            type="button"
            className={styles.item}
            aria-label={`Account menu for ${user.name}`}
            title={user.name}
          >
            <Avatar
              type="user"
              aria-hidden
              id={user.id}
              name={user.name}
              image={user.image}
              size={24}
            />
          </button>
        }
      />
    </nav>
  )
}

const toArea = (value: string): Area | undefined =>
  ([...TOP, 'search', 'settings'] as const).find((a) => a === value)

function Tip({ label, keys, off, children }: Tip.Props) {
  return (
    <Tooltip
      side="right"
      disabled={off}
      content={
        <>
          {label}
          {keys ? (
            <>
              {' '}
              {keys.split(' ').map((k) => (
                <Kbd key={k}>{k}</Kbd>
              ))}
            </>
          ) : null}
        </>
      }
    >
      {children}
    </Tooltip>
  )
}

namespace Tip {
  export interface Props {
    label: string
    /** "G I": the keys that go there. */
    keys?: string | undefined
    /** Nothing shows while the drawer peeks there. */
    off: boolean
    children: ReactElement<Record<string, unknown>>
  }
}

function WorkspaceButton({ off }: { off: boolean }) {
  const { workspaces, workspace } = useWorkspaces(useChosenWorkspace())
  const { data: model } = useSidebarModel(workspace?.slug)
  const { data: caps } = useQuery(capabilitiesQuery())
  const switchWorkspace = useSwitchWorkspace()
  const setNewWorkspaceOpen = useOverlayStore((s) => s.setNewWorkspaceOpen)
  const logo = <img src={mark} alt="" width={22} height={22} />
  if (!workspace) return <span className={styles.workspace}>{logo}</span>
  return (
    <div className={styles.workspace}>
      <WorkspaceSwitcher
        pages
        side="right"
        workspaces={workspaces}
        current={workspace}
        onSelect={switchWorkspace}
        canManage={model?.canManage}
        instanceAdmin={caps?.instanceAdmin}
        {...(caps?.canCreateWorkspace ? { onCreate: () => setNewWorkspaceOpen(true) } : {})}
        trigger={
          <button
            type="button"
            className={styles.item}
            aria-label={`Workspace: ${workspace.name}`}
            {...(off ? {} : { title: workspace.name })}
          >
            {logo}
          </button>
        }
      />
    </div>
  )
}

function ThemeButton({ off }: { off: boolean }) {
  const { resolvedScheme, setMode } = useColorScheme()
  const next = resolvedScheme === 'dark' ? 'light' : 'dark'
  const label = `Switch to the ${next} theme`
  return (
    <Tip label={label} off={off}>
      <button
        type="button"
        className={styles.item}
        aria-label={label}
        onClick={() => setMode(next)}
      >
        {next === 'light' ? (
          <SunIcon size={18} strokeWidth={2} />
        ) : (
          <MoonIcon size={18} strokeWidth={2} />
        )}
      </button>
    </Tip>
  )
}

/** The phone's bar. */
function Bar({ unread, pathOf, has }: Bar.Props) {
  const drawer = useDrawer()
  const navigate = useNavigate()
  const [moreOpen, setMoreOpen] = useState(false)
  const inMore = drawer.page === 'insights' || drawer.page === 'settings'
  // These have pages of their own as well: the page opens, with its drawer's sheet over it.
  const openWithPage = (area: 'insights' | 'settings') => () => {
    if (drawer.page !== area) void navigate({ href: pathOf(area) })
    drawer.openSheet(area)
  }
  const items = useMoreMenuItems([
    { label: 'Search', icon: <SearchIcon />, onSelect: () => drawer.search(true) },
    ...(has('insights')
      ? [
          {
            label: 'Insights',
            icon: <ChartNoAxesColumnIcon />,
            onSelect: openWithPage('insights'),
          },
        ]
      : []),
    { label: 'Settings', icon: <SlidersIcon />, onSelect: openWithPage('settings') },
  ])
  return (
    <nav aria-label="Main" className={styles.bar} {...{ [RAIL_ATTRIBUTE]: '' }}>
      {BAR.filter(has).map((area) => {
        const Icon = ICON[area]
        const count = area === 'inbox' && unread > 0 ? unread : undefined
        const open = drawer.mode === 'sheet' && drawer.area === area
        return (
          <button
            key={area}
            type="button"
            className={styles.tab}
            data-area={area}
            aria-label={labelOf(area, count)}
            aria-expanded={open}
            aria-current={drawer.page === area ? 'page' : undefined}
            onClick={() => (open ? drawer.closeSheet() : drawer.openSheet(area))}
          >
            <span className={styles.tabIcon}>
              <Icon size={18} strokeWidth={2} />
              {count === undefined ? null : (
                <span className={styles.badge} aria-hidden="true">
                  {badge(count)}
                </span>
              )}
            </span>
            <span>{AREA_LABEL[area]}</span>
          </button>
        )
      })}
      <Menu
        open={moreOpen}
        onOpenChange={setMoreOpen}
        size="md"
        side="top"
        align="end"
        items={items}
        trigger={
          <button
            type="button"
            className={styles.tab}
            data-more=""
            aria-current={inMore ? 'page' : undefined}
          >
            <span className={styles.tabIcon}>
              <MenuIcon size={18} strokeWidth={2} />
            </span>
            <span>More</span>
          </button>
        }
      />
    </nav>
  )
}

namespace Bar {
  export interface Props {
    unread: number
    pathOf: (area: Exclude<Area, 'search'>) => string
    /** Whether there is such an area now. */
    has: (area: Area) => boolean
  }
}

export namespace Rail {
  export interface Props {
    user: SessionUser
    /** The pointer is on an area's item (not by touch), or has left the rail. */
    onHover: (area: Area | undefined) => void
  }
}
