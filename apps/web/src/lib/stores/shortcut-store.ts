import { create } from 'zustand'

import type { Shortcut } from '#lib/shortcuts.ts'

/** How long plain keys still do nothing after they were held in the middle of typing. */
export const RUN_MS = 1000

const NO_PAUSE = { typedAt: -Infinity, releasedAt: -Infinity, escaped: false }

/** A screen's handlers, in a ref so they stay current without rebinding. */
export type ShortcutBinding = { current: Shortcut.Handlers }

/**
 * The keyboard layer's state: the stack of bindings (the newest binding of an action wins), the
 * first key of a half-typed chord (`g` of `g i`), and the comment boxes that hold unsent text
 * (while any does, plain keys are the writer's, wherever focus happens to be).
 */
export const useShortcutStore = create<ShortcutStore.State & ShortcutStore.Actions>()(
  (set, get) => ({
    ...initialShortcutState(),
    bind: (binding) => {
      set((s) => ({ bindings: [...s.bindings, binding] }))
      return () => set((s) => ({ bindings: s.bindings.filter((b) => b !== binding) }))
    },
    setPending: (pending) => set({ pending }),
    setDrafting: (id, drafting) =>
      set((s) => {
        if (s.drafting.has(id) === drafting) return s
        const next = new Set(s.drafting)
        if (drafting) next.add(id)
        else next.delete(id)
        return { drafting: next }
      }),
    setHeld: (id, held) =>
      set((s) => {
        if (s.held.has(id) === held) return s
        const next = new Set(s.held)
        if (held) next.add(id)
        else next.delete(id)
        if (held) return { held: next, ...NO_PAUSE }
        // Typed until just now: the rest of the sentence may still come.
        const at = performance.now()
        return { held: next, ...(at - s.typedAt <= RUN_MS ? { releasedAt: at, typedAt: at } : {}) }
      }),
    noteTyped: (typedAt) => set({ typedAt }),
    noteEscape: () => set({ escaped: true }),
    endPause: () => set(NO_PAUSE),
    setAhead: (ahead) => set({ ahead }),
    takeAhead: () => {
      const text = get().ahead?.text ?? ''
      set({ ahead: undefined })
      return text
    },
    reset: () => set(initialShortcutState()),
  }),
)

function initialShortcutState(): ShortcutStore.State {
  return {
    bindings: [],
    pending: undefined,
    drafting: new Set(),
    held: new Set(),
    ...NO_PAUSE,
    ahead: undefined,
  }
}

export namespace ShortcutStore {
  export interface State {
    bindings: readonly ShortcutBinding[]
    pending: { prefix: string; at: number } | undefined
    /** Ids of the comment or reply boxes that are open and have text. */
    drafting: ReadonlySet<string>
    /** What takes the plain keys for now without having the focus: placing a region. */
    held: ReadonlySet<string>
    /** When a letter was last typed that did nothing (on the clock of `event.timeStamp`). */
    typedAt: number
    /** When the keys were let go in the middle of typing: for `RUN_MS` from then nothing decides. */
    releasedAt: number
    /** It was Escape that let them go. */
    escaped: boolean
    /** What was typed since the command menu was asked for, until its field has the focus. */
    ahead: { text: string; at: number } | undefined
  }
  export interface Actions {
    /** Pushes a binding on top of the stack; returns the function that removes it. */
    bind: (binding: ShortcutBinding) => () => void
    setPending: (pending: State['pending']) => void
    /** A comment box (by its own id) now holds, or no longer holds, unsent text. */
    setDrafting: (id: string, drafting: boolean) => void
    setHeld: (id: string, held: boolean) => void
    noteTyped: (at: number) => void
    /** Escape is about to let the held keys go. */
    noteEscape: () => void
    /** The typing is over: plain keys are shortcuts again at once. */
    endPause: () => void
    setAhead: (ahead: State['ahead']) => void
    /** Hands over what was typed ahead, once. */
    takeAhead: () => string
    reset: () => void
  }
}
