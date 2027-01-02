import type { Triage } from '@circi/api'
import { create } from 'zustand'

import { workspaceItemId } from './api.ts'

/** The items dealt with since Triage opened, by ID: on the page, and from its drawer's menus. */
export const useHandledStore = create<HandledStore.State & HandledStore.Actions>()((set) => ({
  handled: new Set(),
  addHandled: (item) =>
    set(({ handled }) => ({ handled: new Set(handled).add(workspaceItemId(item)) })),
  reset: () => set({ handled: new Set() }),
}))

export namespace HandledStore {
  export interface State {
    handled: ReadonlySet<string>
  }
  export interface Actions {
    addHandled: (item: Triage.Item) => void
    reset: () => void
  }
}
