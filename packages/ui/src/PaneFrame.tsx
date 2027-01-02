import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react'
import { createPortal } from 'react-dom'

import { IconButton } from './IconButton.tsx'
import { CloseIcon } from './icons.ts'
import { PanelSlotContext } from './panel-slot.ts'
import { visuallyHidden } from './theme.ts'

import styles from './PaneFrame.module.css'

interface Slots {
  tabs: HTMLElement | null
  drawer: HTMLElement | null
}
const SlotsContext = createContext<Slots>({ tabs: null, drawer: null })

/**
 * The next design's pane: the one lifted surface beside the rail and the drawers. Top to bottom it
 * holds the page's header (`PanelHeader` draws itself into it), a row of view tabs (`PaneTabs`) and
 * the page, which is the only part that scrolls, with room for a drawer at its right (`PaneDrawer`).
 * The page fills the slots from wherever it is in the tree; an empty slot takes no room.
 */
export function PaneFrame({ children, inert }: PaneFrame.Props) {
  const [header, setHeader] = useState<HTMLElement | null>(null)
  const [tabs, setTabs] = useState<HTMLElement | null>(null)
  const [drawer, setDrawer] = useState<HTMLElement | null>(null)
  const slots = useMemo(() => ({ tabs, drawer }), [tabs, drawer])
  return (
    <div className={styles.root} data-panel="" inert={inert}>
      <PanelSlotContext.Provider value={header}>
        <SlotsContext.Provider value={slots}>
          <section className={styles.head} ref={setHeader} />
          <div className={styles.tabs} ref={setTabs} />
          <div className={styles.body}>
            <main
              className={styles.main}
              id="content"
              tabIndex={-1}
              data-scroll-restoration-id="content"
            >
              {children}
            </main>
            <div className={styles.slot} ref={setDrawer} />
          </div>
        </SlotsContext.Provider>
      </PanelSlotContext.Provider>
    </div>
  )
}

/** A page's view tabs and the controls beside them: the row under the header, which never scrolls. */
export function PaneTabs({ children }: PaneTabs.Props) {
  const { tabs } = useContext(SlotsContext)
  return tabs ? createPortal(children, tabs) : null
}

/**
 * A drawer at the right of the page (a build's activity, a peek at a row). From 1200px up it takes
 * its room from the page; below that it lies over the page, and on a phone it covers it. Opening
 * moves focus to its title and closing puts it back where it was; Escape inside it closes it.
 * While closed it is out of the tab order, and its content isn't rendered.
 */
export function PaneDrawer({
  open,
  onClose,
  title,
  tabs,
  actions,
  wide,
  focusOnOpen = true,
  footer,
  children,
}: PaneDrawer.Props) {
  const { drawer } = useContext(SlotsContext)
  const id = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  const from = useRef<Element | null>(null)
  const ready = drawer !== null
  useEffect(() => {
    if (!open || !ready || !focusOnOpen) return undefined
    from.current = document.activeElement
    heading.current?.focus({ preventScroll: true })
    return () => {
      const back = from.current
      // Only when closing left focus nowhere: a person who moved on keeps their place.
      const active = document.activeElement
      if (
        (active === null || active === document.body || !active.isConnected) &&
        back instanceof HTMLElement &&
        back.isConnected
      )
        back.focus({ preventScroll: true })
    }
  }, [open, ready, focusOnOpen])
  if (!drawer || !open) return null
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    onClose()
  }
  return createPortal(
    // Escape anywhere inside closes it; the controls in it are what take the keys otherwise.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <aside
      aria-labelledby={id}
      className={styles.drawer}
      data-wide={wide ? '' : undefined}
      onKeyDown={onKeyDown}
    >
      <div className={styles.drawerHead}>
        <h2
          id={id}
          ref={heading}
          tabIndex={-1}
          className={styles.drawerTitle}
          style={tabs ? visuallyHidden : undefined}
        >
          {title}
        </h2>
        {tabs ? <div className={styles.drawerTabs}>{tabs}</div> : null}
        {actions}
        <IconButton label="Close" onClick={onClose}>
          <CloseIcon />
        </IconButton>
      </div>
      <div className={styles.drawerBody}>{children}</div>
      {footer ? <div className={styles.drawerFoot}>{footer}</div> : null}
    </aside>,
    drawer,
  )
}

export namespace PaneFrame {
  export interface Props {
    children: ReactNode
    /** Out of reach while something covers it (a phone's sheet). */
    inert?: boolean | undefined
  }
}

export namespace PaneTabs {
  export interface Props {
    children: ReactNode
  }
}

export namespace PaneDrawer {
  export interface Props {
    open: boolean
    onClose: () => void
    /** Its heading, which also names it. */
    title: ReactNode
    /** A switch between what the drawer can show, drawn in place of the heading (which still names it). */
    tabs?: ReactNode
    /** Buttons before Close. */
    actions?: ReactNode
    /** 440px instead of 340px: a peek with screenshots in it. */
    wide?: boolean
    /** Off for a drawer that follows the selected row, so the list keeps the keyboard. True. */
    focusOnOpen?: boolean
    /** Stays at the bottom while the content scrolls: the drawer's actions, a comment's field. */
    footer?: ReactNode
    children: ReactNode
  }
}
