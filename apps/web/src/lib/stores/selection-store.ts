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
  reset: () => set(initialSelectionState()),
}))

function initialSelectionState(): SelectionStore.State {
  return { shown: undefined, written: undefined, opening: undefined }
}

export namespace SelectionStore {
  export interface State {
    /** The item the page on screen shows as selected. */
    shown: string | undefined
    /** The item the page itself wrote to the address last: no link, so nothing to select. */
    written: string | undefined
    /** An item pressed in the drawer: its page opens the details once it has it (`useOpening`). */
    opening: { list: 'inbox' | 'triage'; id: string } | undefined
  }
  export interface Actions {
    setShown: (id: string | undefined) => void
    setWritten: (id: string | undefined) => void
    setOpening: (opening: State['opening']) => void
    reset: () => void
  }
}
