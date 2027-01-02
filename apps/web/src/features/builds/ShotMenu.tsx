import type { Build } from '@circi/api'
import { ContextMenu, type Menu } from '@circi/ui'
import { type ReactNode, useState } from 'react'

import { useActionTarget } from '#lib/use-action-target.ts'

/**
 * One right-click menu for the rows inside it (`data-row-id`, one of `items`): `menu` is asked for the row it opens on. It stays that row's, and
 * closes if the row leaves them; between two rows it doesn't open.
 */
export function ShotMenu({ items, menu, children }: ShotMenu.Props) {
  const opened = useActionTarget(items, (d) => d.id)
  // What the menu shows while it fades out, after its row is gone.
  const [last, setLast] = useState<Build.DiffItem>()
  const shot = opened.target ?? last
  return (
    <ContextMenu
      open={opened.target !== undefined}
      items={shot ? menu(shot) : NO_ROW}
      onOpenChange={(open, details) => {
        const { target } = details.event
        const id =
          open && target instanceof Element
            ? target.closest('[data-row-id]')?.getAttribute('data-row-id')
            : undefined
        const row = items.find((d) => d.id === id)
        if (row) {
          setLast(row)
          opened.openFor(row)
        } else {
          if (open) details.cancel()
          opened.close()
        }
      }}
    >
      {children}
    </ContextMenu>
  )
}

/** Before the first right click: the menu needs an entry to listen for one. */
const NO_ROW: Menu.Entry[] = [{ label: 'Open', disabled: true, onSelect: () => {} }]

export namespace ShotMenu {
  export interface Props {
    items: readonly Build.DiffItem[]
    menu: (shot: Build.DiffItem) => Menu.Entry[]
    children: ReactNode
  }
}
