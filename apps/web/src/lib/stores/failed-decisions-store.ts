import { create } from 'zustand'

import { forgetters } from '#lib/forget-private.ts'

let lastId = 0

/**
 * The decisions on screenshots that the server didn't take, for every build, so leaving a build
 * doesn't lose them. Each name has a turn that grows with every decision sent about it: an answer
 * that comes after a newer decision on the same screenshot says nothing about it any more.
 * Gone after a reload.
 */
export const useFailedDecisionsStore = create<
  FailedDecisionsStore.State & FailedDecisionsStore.Actions
>()((set, get) => ({
  failed: [],
  turns: {},
  waiting: {},
  begin: (build, now) => {
    const turns = { ...get().turns }
    const waiting = { ...get().waiting }
    const names = Object.keys(now)
    for (const name of names) {
      const key = keyOf(build, name)
      turns[key] = (turns[key] ?? 0) + 1
      // With one still on its way the page shows that one's result already: not what it was.
      waiting[key] ??= now[name] ?? ''
    }
    set({ turns, waiting, failed: drop(get().failed, build, names) })
    return Object.fromEntries(names.map((name) => [name, turns[keyOf(build, name)] ?? 0]))
  },
  end: (entry, begun, saved) => {
    const { turns, failed } = get()
    const waiting = { ...get().waiting }
    const before: Record<string, string> = {}
    for (const name of entry.names) {
      const key = keyOf(entry.build, name)
      if (turns[key] !== begun[name]) continue
      before[name] = waiting[key] ?? ''
      delete waiting[key]
    }
    const names = Object.keys(before)
    if (saved || names.length === 0) {
      set({ waiting })
      return
    }
    lastId += 1
    set({ waiting, failed: [...failed, { ...entry, names, before, id: lastId }] })
  },
  dismiss: (build, names) => set({ failed: drop(get().failed, build, names) }),
  reset: () => set({ failed: [], turns: {}, waiting: {} }),
}))

const keyOf = (build: string, name: string) => JSON.stringify([build, name])

/** The entries without the ones about these screenshots. */
const drop = (
  all: readonly FailedDecisionsStore.Failed[],
  build: string,
  names: readonly string[],
) => {
  const gone = new Set(names)
  return all.flatMap((entry) => {
    if (entry.build !== build) return [entry]
    const left = entry.names.filter((name) => !gone.has(name))
    if (left.length === entry.names.length) return [entry]
    return left.length === 0 ? [] : [{ ...entry, names: left }]
  })
}

// It names a workspace's builds.
forgetters.add(() => useFailedDecisionsStore.getState().reset())

export namespace FailedDecisionsStore {
  export interface Failed {
    id: number
    /** Which build, as its address. */
    build: string
    names: readonly string[]
    decision: 'approved' | 'rejected'
    reason?: string | undefined
    /** What each screenshot was as the decision was made: a different one now needs a new look. */
    before: Readonly<Record<string, string>>
  }
  export interface State {
    failed: readonly Failed[]
    turns: Readonly<Record<string, number>>
    /** What each screenshot was before the decisions about it that have no answer yet. */
    waiting: Readonly<Record<string, string>>
  }
  export interface Actions {
    /**
     * A decision is sent about these screenshots, each with what it is now: it replaces what failed
     * about them. Returns its turns.
     */
    begin: (build: string, now: Readonly<Record<string, string>>) => Record<string, number>
    /** The answer came. Refused, it is kept for the names nobody here has decided again since. */
    end: (
      entry: Omit<Failed, 'id' | 'before'>,
      begun: Readonly<Record<string, number>>,
      saved: boolean,
    ) => void
    dismiss: (build: string, names: readonly string[]) => void
    reset: () => void
  }
}
