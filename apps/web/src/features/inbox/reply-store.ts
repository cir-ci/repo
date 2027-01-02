import { create } from 'zustand'

/**
 * Replies that are being written, by notification: they outlast the field, which goes when another
 * notification is chosen or a live update removes this one, until the server has them.
 */
export const useReplyStore = create<ReplyStore.State & ReplyStore.Actions>()((set) => ({
  ...initialReplyState(),
  setDraft: (id, body) => set((s) => ({ drafts: { ...s.drafts, [id]: body } })),
  start: (id) => set((s) => ({ sending: new Set(s.sending).add(id) })),
  finish: (id, sent) =>
    set((s) => {
      const sending = new Set(s.sending)
      sending.delete(id)
      // What was written since it was sent stays.
      const drafts = s.drafts[id]?.trim() === sent ? { ...s.drafts, [id]: '' } : s.drafts
      return { sending, drafts }
    }),
  reset: () => set(initialReplyState()),
}))

function initialReplyState(): ReplyStore.State {
  return { drafts: {}, sending: new Set() }
}

export namespace ReplyStore {
  export interface State {
    drafts: Readonly<Record<string, string>>
    /** The notifications whose reply is on its way: a second press sends nothing. */
    sending: ReadonlySet<string>
  }
  export interface Actions {
    setDraft: (id: string, body: string) => void
    start: (id: string) => void
    /** The server answered; `sent` is the text it has, missing when it refused. */
    finish: (id: string, sent?: string) => void
    reset: () => void
  }
}
