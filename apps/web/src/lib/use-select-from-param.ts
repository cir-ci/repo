import { useRouterState } from '@tanstack/react-router'
import { useEffect } from 'react'

import { useSelectionStore } from './stores/selection-store.ts'
import { searchText } from './use-resting-write.ts'

/**
 * A list page that can be opened with an item chosen (`?item=<id>`, from a search result or a
 * link): puts that item's id in the list's cursor, so it is the selected row once the list has it.
 */
export function useSelectFromParam(
  select: (id: string | undefined) => void,
  param = 'item',
): string | undefined {
  const id = useRouterState({
    select: (s) => searchText(s.location.search, param),
  })
  useEffect(() => {
    // What the page wrote itself is no link: the selection may have moved on since.
    if (id !== undefined && id !== useSelectionStore.getState().written) select(id)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the choice is made when the address changes
  }, [id])
  return id
}
