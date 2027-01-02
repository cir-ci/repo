/** Where the next design's drawers are kept in the browser (`stores/drawer-store.ts`). */
export const DRAWER_KEY = 'circi.drawers'

/** How a store that isn't part of the first load drops what it knows of a workspace; it adds itself. */
export const forgetters = new Set<() => void>()

/** Runs them at sign-out. The drawers' store may not have loaded: what it keeps is edited in place. */
export function forgetLazyStores(): void {
  for (const forget of forgetters) forget()
  try {
    const kept = localStorage.getItem(DRAWER_KEY)
    if (kept !== null) localStorage.setItem(DRAWER_KEY, withoutProjects(kept))
  } catch {
    // Blocked storage, or something that isn't the store's: nothing of it may stay.
    try {
      localStorage.removeItem(DRAWER_KEY)
    } catch {
      // No storage to clear.
    }
  }
}

/** The stored drawers with every person's `projects` (they name a workspace's projects) emptied. */
const withoutProjects = (kept: string): string =>
  JSON.stringify(JSON.parse(kept), (key, value: unknown) => (key === 'projects' ? {} : value))
