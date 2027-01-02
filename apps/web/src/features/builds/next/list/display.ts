import { GROUPS, type GroupBy, type Order, ORDERS } from '#features/builds/list/display-options.ts'

/** The next design's display options of a builds list: today's list keeps its own, so neither changes the other. */

export const PROPERTIES = [
  'footprint',
  'changes',
  'branch',
  'commit',
  'pr',
  'author',
  'age',
] as const
export type Property = (typeof PROPERTIES)[number]
export const PROPERTY_LABEL: Record<Property, string> = {
  footprint: 'Footprint',
  changes: 'Changes',
  branch: 'Branch',
  commit: 'Commit',
  pr: 'Pull request',
  author: 'Author',
  age: 'Age',
}

export interface NextDisplay {
  groupBy: GroupBy
  order: Order
  show: readonly Property[]
}

export const NEXT_DISPLAY: NextDisplay = {
  groupBy: 'status',
  order: 'newest',
  show: ['footprint', 'changes', 'pr', 'author', 'age'],
}

export const NEXT_DISPLAY_KEY = 'circi.builds.next-display'

/** Options from untrusted text (what localStorage holds): anything wrong falls back to the default. */
export function parseNextDisplay(text: string | null | undefined): NextDisplay {
  let raw: unknown
  try {
    raw = text ? JSON.parse(text) : undefined
  } catch {
    raw = undefined
  }
  const get = (key: string): unknown =>
    typeof raw === 'object' && raw !== null ? Reflect.get(raw, key) : undefined
  const show = get('show')
  return {
    groupBy: GROUPS.find((g) => g === get('groupBy')) ?? NEXT_DISPLAY.groupBy,
    order: ORDERS.find((o) => o === get('order')) ?? NEXT_DISPLAY.order,
    show: Array.isArray(show) ? PROPERTIES.filter((p) => show.includes(p)) : NEXT_DISPLAY.show,
  }
}
