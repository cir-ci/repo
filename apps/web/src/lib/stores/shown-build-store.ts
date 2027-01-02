import type { Build } from '@circi/api'
import { create } from 'zustand'

import { forgetters } from '#lib/forget-private.ts'

/**
 * The build review on screen, as it shows it: what the command menu's decisions are about. Nothing
 * while no build's review is shown, also while it loads or when it couldn't be loaded.
 */
export const useShownBuildStore = create<ShownBuildStore.State>()(() => ({
  shown: undefined,
  page: undefined,
}))

forgetters.add(() => useShownBuildStore.setState({ shown: undefined, page: undefined }))

export namespace ShownBuildStore {
  export interface Shown {
    detail: Build.Detail
    /** The screenshot on screen. */
    shot: Build.DiffItem | undefined
  }
  /** What the page's own keys do, about the build as it was shown. */
  export interface Page {
    approve: (as: Shown) => void
    approveAll: (as: Shown) => void
    reject: (as: Shown) => void
  }
  export interface State {
    shown: Shown | undefined
    /** A page that has rules for deciding (the next design's review) decides itself, also for the menu. */
    page: Page | undefined
  }
}
