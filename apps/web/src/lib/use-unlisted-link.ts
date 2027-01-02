import { useState } from 'react'

/**
 * Whether `chosen` is a link to an item that hasn't been in the list (gone, or not loaded yet), so
 * a page shows no other in its place. An item that was there and that a find text or a filter hides
 * isn't one: the selection then goes to the first row.
 */
export function useUnlistedLink(chosen: string | undefined, ids: readonly string[]): boolean {
  const [listed, setListed] = useState<string>()
  const here = chosen !== undefined && ids.includes(chosen)
  if (here && listed !== chosen) setListed(chosen)
  return chosen !== undefined && !here && listed !== chosen
}
