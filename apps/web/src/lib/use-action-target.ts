import { useState } from 'react'

/**
 * The item an open dialog or menu is about. An action belongs to the item it was opened for: the
 * target never follows the selection, and when the item leaves `items` there is no target any more,
 * so the dialog or menu (open while there is a `target`) closes and stays closed. With `hold` (the
 * items are being worked out again) an item that is missing stays the target until that is over.
 */
export function useActionTarget<T>(
  items: readonly T[],
  getId: (item: T) => string,
  hold = false,
): useActionTarget.Result<T> {
  const [opened, setOpened] = useState<T>()
  const id = opened === undefined ? undefined : getId(opened)
  const target =
    id === undefined
      ? undefined
      : (items.find((item) => getId(item) === id) ?? (hold ? opened : undefined))
  if (opened !== undefined && target === undefined) setOpened(undefined)
  return {
    target,
    openFor: (item) => setOpened(() => item),
    close: () => setOpened(undefined),
  }
}

export namespace useActionTarget {
  export interface Result<T> {
    target: T | undefined
    openFor: (item: T) => void
    close: () => void
  }
}
