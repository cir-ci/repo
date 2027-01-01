import { DrawerIcon, IconButton, Kbd, LinkIcon, Tooltip } from '@circi/ui'

import { useCopy } from '#lib/use-copy.ts'

import { DRAWER_TOGGLE_ATTRIBUTE, useDrawer } from './use-drawer.ts'

import styles from './DrawerToggle.module.css'

/** The first thing in the pane's header: opens and closes the drawer. A phone's bar does that instead. */
export function DrawerToggle() {
  const drawer = useDrawer()
  if (drawer.size === 'phone') return null
  return (
    <Tooltip
      side="bottom"
      content={
        <>
          {drawer.shown ? 'Close' : 'Open'} drawer <Kbd>[</Kbd>
        </>
      }
    >
      <IconButton
        label="Drawer"
        className={styles.toggle}
        aria-expanded={drawer.shown}
        aria-keyshortcuts="[ Meta+\"
        {...{ [DRAWER_TOGGLE_ATTRIBUTE]: '' }}
        data-header-fixed=""
        onClick={() => drawer.toggle()}
      >
        <DrawerIcon strokeWidth={2} />
      </IconButton>
    </Tooltip>
  )
}

/** The last thing in the pane's header: copies the page's address. */
export function CopyLinkButton() {
  const { copy } = useCopy()
  return (
    <Tooltip
      side="bottom"
      content={
        <>
          Copy link <Kbd>⌘</Kbd> <Kbd>⇧</Kbd> <Kbd>C</Kbd>
        </>
      }
    >
      <IconButton
        label="Copy link"
        aria-keyshortcuts="Meta+Shift+C"
        onClick={() => void copy(location.href, 'Link')}
      >
        <LinkIcon strokeWidth={2} />
      </IconButton>
    </Tooltip>
  )
}
