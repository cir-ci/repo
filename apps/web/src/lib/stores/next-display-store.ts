import { create } from 'zustand'

import {
  NEXT_DISPLAY,
  NEXT_DISPLAY_KEY,
  type NextDisplay,
  parseNextDisplay,
} from '#features/builds/next/list/display.ts'

function stored(): NextDisplay {
  try {
    return parseNextDisplay(localStorage.getItem(NEXT_DISPLAY_KEY))
  } catch {
    return NEXT_DISPLAY
  }
}

/**
 * How the next design's builds lists are grouped, ordered and drawn, kept in localStorage. Without
 * storage (a private window) the options last for this visit.
 */
export const useNextDisplayStore = create<NextDisplayStore.State & NextDisplayStore.Actions>()(
  (set, get) => ({
    display: stored(),
    setDisplay: (change) => {
      const display = { ...get().display, ...change }
      set({ display })
      try {
        localStorage.setItem(NEXT_DISPLAY_KEY, JSON.stringify(display))
      } catch {
        // Not kept (blocked storage).
      }
    },
    reset: () => set({ display: stored() }),
  }),
)

export namespace NextDisplayStore {
  export interface State {
    display: NextDisplay
  }
  export interface Actions {
    setDisplay: (change: Partial<NextDisplay>) => void
    /** What is stored, or the defaults. */
    reset: () => void
  }
}
