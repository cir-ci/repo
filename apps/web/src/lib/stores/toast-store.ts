import { createToastManager, TOAST_ERROR_MS, type ToastTone } from '@circi/ui'
import { create } from 'zustand'

import { HttpError, isOffline, OFFLINE } from '#lib/http.ts'

/** How long a toast with Undo stays. The server keeps the undo for longer (30 seconds). */
export const UNDO_MS = 6000

/** What a toast says, and how to take back the change it confirms. */
export interface ToastInput {
  message: string
  /** `success` (the default) or `error`; an error stays longer. */
  tone?: ToastTone
  /**
   * Takes the change back (the server's `POST …/undo/:id` with the token the action returned, or
   * the exact inverse call). Left out: the change is not undoable and the toast only confirms it.
   * `only`: these screenshots of the decision, when the others were decided again since.
   */
  undo?: (only?: readonly string[]) => Promise<unknown>
  /** What to say when the undo fails for no reason the server gave. */
  undoFailed?: string
  /**
   * The decision it confirms, in the next design: only the newest of these shows, and the Undo of
   * the ones before stays with their screenshots for as long as the server takes it
   * (`useKeptUndo`).
   */
  decision?: ToastDecision
  /** Goes when the next decision's toast comes (a decision's own does, unless it `stays`). */
  passing?: boolean
}

export interface ToastDecision {
  /** The build: `workspace/project/number`. */
  build: string
  names: readonly string[]
  decision: 'approved' | 'rejected'
  /** It says more than that it was saved (something was left out): a later one leaves it there. */
  stays: boolean
}

/** How long Undo stays with a screenshot: a little less than the server's 30 seconds. */
export const KEPT_UNDO_MS = 28_000

/** The renderer's manager: the `ToastProvider` in the app (and in test renders) takes this one. */
export const toastManager = createToastManager()

/** The undo of each toast still open, by toast ID. */
const undos = new Map<string, NonNullable<ToastInput['undo']>>()
const undoFailures = new Map<string, string | undefined>()

/**
 * The toasts at the foot of the page, one entry for each that is open: a confirmation (`Approved
 * build #148`) or a failure (`Couldn't save: …`), with Undo while a change can still be taken
 * back. The change has already happened; Undo reverts it, and says why when it can't (somebody
 * changed the same thing since, or it took too long). The component that draws them is
 * `ToastViewport` in `@circi/ui`; screen readers hear each one through its live region, so a
 * message is never also announced.
 */
export const useToastStore = create<ToastStore.State & ToastStore.Actions>()((set, get) => ({
  toasts: [],
  kept: [],
  show: (input) => {
    const tone = input.tone ?? 'success'
    const { decision } = input
    if (decision) for (const t of get().toasts) if (t.slot) get().dismiss(t.id)
    const ref = { id: '' }
    const id: string = toastManager.add({
      title: input.message,
      timeout: tone === 'error' ? TOAST_ERROR_MS : input.undo ? UNDO_MS : undefined,
      data: { tone },
      onClose: () => forget(ref.id),
      ...(input.undo
        ? {
            actionProps: {
              children: 'Undo',
              onClick: () => void get().undo(ref.id),
            },
          }
        : {}),
    })
    ref.id = id
    if (input.undo) {
      undos.set(id, input.undo)
      undoFailures.set(id, input.undoFailed)
    }
    if (decision && input.undo) {
      const { build, names, decision: made } = decision
      const entry = { id, build, names, decision: made, until: Date.now() + KEPT_UNDO_MS }
      // The newest decision on a screenshot is the one to take back.
      set((s) => ({
        kept: [...s.kept.flatMap((k) => (k.build === build ? without(k, names) : [k])), entry],
      }))
      setTimeout(() => drop(id), KEPT_UNDO_MS)
    }
    set((s) => ({
      toasts: [
        ...s.toasts,
        {
          id,
          message: input.message,
          tone,
          undoable: input.undo !== undefined,
          slot: input.passing ?? (decision !== undefined && !decision.stays),
        },
      ],
    }))
    return id
  },
  undo: async (id) => {
    const run = undos.get(id)
    const failed = undoFailures.get(id)
    const kept = get().kept.find((k) => k.id === id)
    const passing = kept !== undefined || get().toasts.some((t) => t.id === id && t.slot)
    drop(id)
    get().dismiss(id)
    if (!run) return
    try {
      await run(kept?.part ? kept.names : undefined)
      get().show({ message: 'Undone', passing })
    } catch (error) {
      // A refusal carries its reason (409: "Someone changed this review since…").
      const refused = error instanceof HttpError && error.status < 500 ? error.message : undefined
      const reason = isOffline(error) ? OFFLINE : refused
      // It never got a word from the server about it: the Undo on the screenshot is there again.
      if (kept && refused === undefined) keepAgain(kept, run, failed)
      get().show({ message: reason ?? failed ?? "Couldn't undo that", tone: 'error' })
    }
  },
  dismiss: (id) => {
    toastManager.close(id)
    forget(id)
  },
  reset: () => {
    toastManager.close()
    undos.clear()
    undoFailures.clear()
    set({ toasts: [], kept: [] })
  },
}))

/** Lets go of the Undo that stayed with the screenshots. */
function drop(id: string): void {
  useToastStore.setState((s) => ({ kept: s.kept.filter((k) => k.id !== id) }))
  if (!useToastStore.getState().toasts.some((t) => t.id === id)) forget(id)
}

/** What is left of an earlier decision to take back once these screenshots were decided again. */
function without(kept: ToastStore.Kept, names: readonly string[]): ToastStore.Kept[] {
  const rest = kept.names.filter((name) => !names.includes(name))
  if (rest.length === kept.names.length) return [kept]
  return rest.length > 0 ? [{ ...kept, names: rest, part: true }] : []
}

/** Puts back an Undo that failed, for the rest of its time and for what wasn't decided since. */
function keepAgain(
  kept: ToastStore.Kept,
  run: NonNullable<ToastInput['undo']>,
  failed: string | undefined,
): void {
  if (Date.now() >= kept.until) return
  const now = useToastStore.getState().kept
  const since = now.flatMap((k) => (k.build === kept.build ? k.names : []))
  const [left] = without(kept, since)
  if (!left) return
  undos.set(kept.id, run)
  undoFailures.set(kept.id, failed)
  useToastStore.setState({ kept: [...now, left] })
}

/** The decision on a screenshot that can still be taken back, whether or not its toast is there. */
export const useKeptUndo = (
  build: string,
  name: string | undefined,
  decision: string,
): ToastStore.Kept | undefined =>
  useToastStore((s) =>
    s.kept.find(
      (k) =>
        k.build === build &&
        k.decision === decision &&
        name !== undefined &&
        k.names.includes(name),
    ),
  )

function forget(id: string): void {
  if (!useToastStore.getState().kept.some((k) => k.id === id)) {
    undos.delete(id)
    undoFailures.delete(id)
  }
  useToastStore.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
}

export namespace ToastStore {
  export interface Entry {
    id: string
    message: string
    tone: ToastTone
    undoable: boolean
    /** A decision's, which the next one replaces. */
    slot: boolean
  }
  /** An Undo that stays with its screenshots when the toast is gone. */
  export interface Kept extends Omit<ToastDecision, 'stays'> {
    id: string
    /** When the server stops taking it. */
    until: number
    /** Some of its screenshots were decided again since: only `names` are taken back. */
    part?: true
  }
  export interface State {
    toasts: Entry[]
    kept: Kept[]
  }
  export interface Actions {
    /** Opens a toast; returns its ID. */
    show: (input: ToastInput) => string
    /** Runs the toast's undo (after closing it) and says how it went. */
    undo: (id: string) => Promise<void>
    dismiss: (id: string) => void
    reset: () => void
  }
}
