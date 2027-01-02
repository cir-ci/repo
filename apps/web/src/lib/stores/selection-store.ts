import { create } from 'zustand'

/**
 * What a list page and the next design's drawer beside it tell each other about the selected item,
 * without waiting for the address, which follows a moment later (`useRestingWrite`).
 */
export const useSelectionStore = create<SelectionStore.State & SelectionStore.Actions>()((set) => ({
  ...initialSelectionState(),
  setShown: (shown) => set({ shown }),
  setWritten: (written) => set({ written }),
  setOpening: (opening) => set({ opening }),
  setLeave: (leave) => set({ leave }),
  reset: () => set(initialSelectionState()),
}))

function initialSelectionState(): SelectionStore.State {
  return { shown: undefined, written: undefined, opening: undefined, leave: undefined }
}

export namespace SelectionStore {
  export interface State {
    /** The item the page on screen shows as selected. */
    shown: string | undefined
    /** The item the page itself wrote to the address last: no link, so nothing to select. */
    written: string | undefined
    /** A notification pressed in the drawer: it is read at once, not after a moment. */
    opening: string | undefined
    /**
     * Call it for an item about to leave the page's list because of something done in the drawer:
     * when it is the selected one, the page selects the next in the same step (`useQueuePane`).
     */
    leave: ((id: string) => void) | undefined
  }
  export interface Actions {
    setShown: (id: string | undefined) => void
    setWritten: (id: string | undefined) => void
    setOpening: (opening: State['opening']) => void
    setLeave: (leave: State['leave']) => void
    reset: () => void
  }
}
