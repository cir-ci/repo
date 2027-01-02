import {
  EyeIcon,
  GlobeIcon,
  KeyIcon,
  SlidersIcon,
  SquareDashedIcon,
  UsersIcon,
  WebhookIcon,
} from '@circi/ui'
import type { ReactNode } from 'react'

import type { ProjectSettingsKey } from '#app/shell-model.ts'

/** The icon of each of a project's settings pages, in its hub and in the settings menu. */
export const PROJECT_PAGE_ICONS: Record<ProjectSettingsKey, ReactNode> = {
  general: <SlidersIcon />,
  members: <UsersIcon />,
  token: <KeyIcon />,
  reviews: <EyeIcon />,
  'ignore-regions': <SquareDashedIcon />,
  webhooks: <WebhookIcon />,
  sites: <GlobeIcon />,
}
