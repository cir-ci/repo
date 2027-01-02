import { ToastProvider, ToastViewport, useDesign } from '@circi/ui'

import { toastManager, useToastStore } from '#lib/stores/toast-store.ts'

/** The one place toasts are drawn, at the foot of the page; mounted once around the app. */
export function ToastHost() {
  const next = useDesign() === 'next'
  // Three at a time, or as many as it takes: Undo is only there while its toast is, so quick
  // changes in a row never hide one that still has it. The next design hides none: decisions there
  // share one toast, and a failure isn't pushed away by what goes well after it.
  const limit = useToastStore((s) => {
    if (next) return Math.max(3, s.toasts.length)
    const oldest = s.toasts.findIndex((t) => t.undoable)
    return oldest < 0 ? 3 : Math.max(3, s.toasts.length - oldest)
  })
  return (
    <ToastProvider manager={toastManager} limit={limit}>
      <ToastViewport />
    </ToastProvider>
  )
}
