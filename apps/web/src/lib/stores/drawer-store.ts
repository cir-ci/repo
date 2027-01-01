import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'

import { DRAWER_KEY, forgetters } from '#lib/forget-private.ts'

/**
 * The next design's drawers: what each person set (kept in this browser, apart per person) and what
 * is open right now (never kept). `app/next/use-drawer.ts` turns it into what the screen shows.
 */

/** The drawer's width in px: what it starts at, the range of a drag, and where a drag closes it. */
export const DRAWER_WIDTH = { default: 272, min: 220, max: 400, close: 140 } as const

/** The rail's items, each with its own drawer. */
export type Area = 'home' | 'inbox' | 'reviews' | 'triage' | 'insights' | 'search' | 'settings'

const safeStorage: StateStorage = {
  getItem: (name) => {
    try {
      return localStorage.getItem(name)
    } catch {
      return null
    }
  },
  setItem: (name, value) => {
    try {
      localStorage.setItem(name, value)
    } catch {
      // Not kept (private window, blocked storage).
    }
  },
  removeItem: (name) => {
    try {
      localStorage.removeItem(name)
    } catch {
      // Nothing to remove.
    }
  },
}

const clampWidth = (width: number) =>
  Math.min(DRAWER_WIDTH.max, Math.max(DRAWER_WIDTH.min, Math.round(width)))

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const flags = (value: unknown): Record<string, boolean> =>
  isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).filter((e): e is [string, boolean] => typeof e[1] === 'boolean'),
      )
    : {}

const DEFAULTS: DrawerStore.Prefs = {
  width: DRAWER_WIDTH.default,
  open: true,
  sections: {},
  projects: {},
}

/** What was stored for one person, field by field: anything that isn't what it should be is the default. */
function readPrefs(value: unknown): DrawerStore.Prefs {
  if (!isRecord(value)) return DEFAULTS
  const width = value['width']
  return {
    width: typeof width === 'number' && Number.isFinite(width) ? clampWidth(width) : DEFAULTS.width,
    open: value['open'] !== false,
    sections: flags(value['sections']),
    projects: flags(value['projects']),
  }
}

const closed = (): DrawerStore.Showing => ({
  over: false,
  buildOpen: false,
  peek: undefined,
  sheet: undefined,
  search: false,
})

export const useDrawerStore = create<DrawerStore.State & DrawerStore.Actions>()(
  persist(
    (set) => {
      const change = (patch: (prefs: DrawerStore.Prefs) => Partial<DrawerStore.Prefs>) =>
        set((s) => {
          const prefs = s.people[s.user] ?? DEFAULTS
          return { people: { ...s.people, [s.user]: { ...prefs, ...patch(prefs) } } }
        })
      return {
        people: {},
        user: '',
        ...closed(),
        setUser: (user) => set((s) => (s.user === user ? s : { user, ...closed() })),
        setWidth: (width) => change(() => ({ width: clampWidth(width) })),
        setOpen: (open) => change(() => ({ open })),
        setSection: (id, open) =>
          change((prefs) => ({ sections: { ...prefs.sections, [id]: open } })),
        setProject: (id, open) =>
          change((prefs) => ({ projects: { ...prefs.projects, [id]: open } })),
        show: (showing) => set(showing),
        // The names of projects are the workspace's: they don't stay behind on a shared computer.
        forgetPrivate: () =>
          set((s) => {
            const people = Object.entries(s.people)
            return people.length === 0
              ? s
              : {
                  people: Object.fromEntries(
                    people.map(([id, prefs]) => [id, { ...prefs, projects: {} }]),
                  ),
                }
          }),
        reset: () => set({ people: {}, user: '', ...closed() }),
      }
    },
    {
      name: DRAWER_KEY,
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({ people: s.people }),
      merge: (persisted, current) => {
        const people = isRecord(persisted) ? persisted['people'] : undefined
        return {
          ...current,
          people: isRecord(people)
            ? Object.fromEntries(Object.entries(people).map(([id, v]) => [id, readPrefs(v)]))
            : {},
        }
      },
    },
  ),
)

forgetters.add(() => useDrawerStore.getState().forgetPrivate())

// Another tab changed it: take that over, or this tab's next write would put the old values back.
if (typeof window !== 'undefined')
  window.addEventListener('storage', (event) => {
    if (event.key === DRAWER_KEY) void useDrawerStore.persist.rehydrate()
  })

/** What the signed-in person set: width, open, folded sections and expanded projects. */
export const useDrawerPrefs = (): DrawerStore.Prefs =>
  useDrawerStore((s) => s.people[s.user] ?? DEFAULTS)

export namespace DrawerStore {
  export interface Prefs {
    width: number
    /** Whether the drawer is docked beside the pane (from 1024px up, outside a build). */
    open: boolean
    /** Sections folded (`false`) or opened (`true`) by hand, by id. */
    sections: Record<string, boolean>
    /** Projects whose pages show in Home's drawer, by `workspace/project`. */
    projects: Record<string, boolean>
  }
  /** What is open now; gone with the page. */
  export interface Showing {
    /** Over the pane, between a phone and 1024px. */
    over: boolean
    /** Docked on a build's page, which starts without it each time. */
    buildOpen: boolean
    /** The area under the pointer on the rail, while the drawer is closed. */
    peek: Area | undefined
    /** The area in the phone's sheet. */
    sheet: Area | undefined
    /** Search takes the drawer's place. */
    search: boolean
  }
  export interface State extends Showing {
    people: Record<string, Prefs>
    /** The signed-in person's id; empty before the shell has said who it is. */
    user: string
  }
  export interface Actions {
    setUser: (user: string) => void
    setWidth: (width: number) => void
    setOpen: (open: boolean) => void
    setSection: (id: string, open: boolean) => void
    setProject: (id: string, open: boolean) => void
    show: (showing: Partial<Showing>) => void
    /** Drops what names a workspace's projects (sign-out, another person). */
    forgetPrivate: () => void
    reset: () => void
  }
}
