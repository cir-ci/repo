import { create } from 'zustand'

/** The requests whose reviewer was nudged here (once a day is all the server takes), for the page and the drawer. */
export const useNudgedStore = create<NudgedStore.State & NudgedStore.Actions>()((set) => ({
  nudged: new Set(),
  addNudged: (id) => set(({ nudged }) => ({ nudged: new Set(nudged).add(id) })),
  reset: () => set({ nudged: new Set() }),
}))

export namespace NudgedStore {
  export interface State {
    nudged: ReadonlySet<string>
  }
  export interface Actions {
    addNudged: (id: string) => void
    reset: () => void
  }
}
