import { create } from 'zustand'

import { forgetters } from '#lib/forget-private.ts'

/** How many lists are remembered: the last ones somebody was in. */
const KEPT = 10

/**
 * Where the person was in each long list, so Back finds it as it was: what was loaded, the row that
 * was selected, and the groups that were folded. For this visit only.
 */
export const useListPlaceStore = create<ListPlaceStore.State & ListPlaceStore.Actions>()((set) => ({
  places: {},
  keep: (list, place) =>
    set(({ places }) => {
      const { [list]: was, ...others } = places
      const kept = Object.entries(others).slice(1 - KEPT)
      return { places: { ...Object.fromEntries(kept), [list]: { ...was, ...place } } }
    }),
  reset: () => set({ places: {} }),
}))

// It names a workspace's builds.
forgetters.add(() => useListPlaceStore.getState().reset())

export namespace ListPlaceStore {
  export interface Place {
    /** How many pages of each group were asked for. */
    pages?: Readonly<Record<string, number>>
    /** The pages themselves, by what they are; the list knows their shape. */
    held?: ReadonlyMap<string, unknown>
    selected?: string | undefined
    folded?: ReadonlySet<string>
  }
  export interface State {
    places: Readonly<Record<string, Place>>
  }
  export interface Actions {
    keep: (list: string, place: Place) => void
    reset: () => void
  }
}
