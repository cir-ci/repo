import { PROJECT_SETTINGS_PAGES, type ProjectSettingsKey } from '#app/shell-model.ts'

/** Where each of a project's settings pages is. */
export const PROJECT_PAGE_PATHS = {
  general: '/$workspace/$project/settings/general',
  members: '/$workspace/$project/settings/members',
  token: '/$workspace/$project/settings/token',
  reviews: '/$workspace/$project/settings/reviews',
  webhooks: '/$workspace/$project/settings/webhooks',
  'ignore-regions': '/$workspace/$project/settings/ignore-regions',
  sites: '/$workspace/$project/settings/sites',
} as const satisfies Record<ProjectSettingsKey, string>

/** Pages of a project's settings every member has; the rest are for owners and admins. */
const MEMBER_PAGES: ReadonlySet<ProjectSettingsKey> = new Set(['members', 'ignore-regions'])

/** The settings pages someone has in a project: all of them for owners and admins. */
export function projectPages(canManage: boolean) {
  return PROJECT_SETTINGS_PAGES.filter((page) => canManage || MEMBER_PAGES.has(page.key))
}
