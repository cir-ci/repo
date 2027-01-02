import { projectSettingsKey } from '#app/shell-model.ts'

const AREAS = new Set(['account', 'instance', 'workspaces', 'inbox', 'integrations'])

/** The project an address is inside (its builds, its settings), if it is one. */
export function projectInAddress(pathname: string | undefined, workspace: string) {
  const [first, second] = (pathname ?? '').split(/[?#]/)[0]!.split('/').filter(Boolean)
  if (!first || !second || AREAS.has(first)) return undefined
  return decode(first) === workspace ? decode(second) : undefined
}

/** What the menu marks as the page being viewed: one entry on every settings page. */
export function menuSelection(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean)
  if (parts[0] === 'account') return `account/${parts[1]}`
  if (parts[0] === 'instance') return `instance/${parts[1] ?? 'overview'}`
  // The one page a kind of integration is set up on for the whole instance.
  if (parts[0] === 'integrations') return 'instance/settings'
  if (parts[0] === 'workspaces' && parts[2] === 'settings')
    return `workspace/${parts[3] ?? 'overview'}`
  return `project/${projectSettingsKey(pathname) ?? 'overview'}`
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}
