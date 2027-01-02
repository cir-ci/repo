import { useRouterState } from '@tanstack/react-router'

import { DrawerBody, DrawerHead } from '#app/next/DrawerParts.tsx'

import { SettingsMenu } from './SettingsMenu.tsx'
import { SettingsBack } from './SettingsNav.tsx'

import styles from './Drawers.module.css'

/** Settings' drawer: the way back to the page you came from, then the settings pages. */
export function SettingsDrawer() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  return (
    <>
      <DrawerHead lead={<SettingsBack />} />
      <DrawerBody current={pathname}>
        <h2 className={styles.heading} tabIndex={-1}>
          Settings
        </h2>
        <nav aria-label="Settings">
          <SettingsMenu />
        </nav>
      </DrawerBody>
    </>
  )
}
