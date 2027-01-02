import { create } from 'zustand'

export const NEXT_REVIEW_KEY = 'circi:next-review'

const DEFAULTS: NextReviewStore.State = { names: false, outlines: true }

function stored(): NextReviewStore.State {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(NEXT_REVIEW_KEY) ?? '{}')
    if (typeof value !== 'object' || value === null) return DEFAULTS
    return {
      names: 'names' in value ? value.names === true : DEFAULTS.names,
      outlines: 'outlines' in value ? value.outlines !== false : DEFAULTS.outlines,
    }
  } catch {
    return DEFAULTS
  }
}

/** How the next design's build review is drawn, kept in localStorage (for this visit without it). */
export const useNextReviewStore = create<NextReviewStore.State & NextReviewStore.Actions>()(
  (set, get) => ({
    ...stored(),
    change: (next) => {
      set(next)
      const { names, outlines } = get()
      try {
        localStorage.setItem(NEXT_REVIEW_KEY, JSON.stringify({ names, outlines }))
      } catch {
        // Not kept (blocked storage).
      }
    },
    reset: () => set(stored()),
  }),
)

export namespace NextReviewStore {
  export interface State {
    /** The strip lists the screenshots' names instead of footprints. */
    names: boolean
    /** The changed areas are outlined on the images. */
    outlines: boolean
  }
  export interface Actions {
    change: (next: Partial<State>) => void
    /** What is stored, or the defaults. */
    reset: () => void
  }
}
