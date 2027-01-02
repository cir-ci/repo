import {
  CloseIcon,
  ContextMenu,
  IconButton,
  type Menu,
  NavSection,
  SearchIcon,
  Text,
  Tooltip,
  visuallyHidden,
} from '@circi/ui'
import type { NavigateOptions } from '@tanstack/react-router'
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'

import { useFindParam } from '#lib/find.ts'
import { FindField } from '#lib/FindField.tsx'
import { HttpError } from '#lib/http.ts'
import { QueryBoundary } from '#lib/QueryBoundary.tsx'
import { useDrawerPrefs, useDrawerStore } from '#lib/stores/drawer-store.ts'
import { isPlainClick, useClientLink } from '#lib/use-client-link.ts'
import { useSlashKey } from '#lib/use-slash-key.ts'

import { DRAWER_ATTRIBUTE, focusSoon, useDrawer } from './use-drawer.ts'

import styles from './DrawerParts.module.css'

/**
 * What every area's drawer is made of. A drawer is a component that returns a `DrawerHead`, then
 * optionally a `DrawerBar` (choices that stay put), then a `DrawerBody` with its rows. The shell
 * draws the surface, the width, the peek and the sheet around it.
 */

/** The drawer's first line: its title, its own buttons and, on a phone, Close. */
export function DrawerHead({ title, lead, actions }: DrawerHead.Props) {
  const drawer = useDrawer()
  return (
    <div className={styles.head}>
      {title === undefined ? null : (
        <h2 className={styles.title} tabIndex={-1}>
          {title}
        </h2>
      )}
      {lead ?? <span className={styles.grow} />}
      {actions}
      {drawer.size === 'phone' ? (
        <IconButton label="Close" onClick={drawer.closeSheet}>
          <CloseIcon />
        </IconButton>
      ) : null}
    </div>
  )
}

/** Choices under the title (tabs, a project, a time range): they stay while the rows scroll. */
export function DrawerBar({ children }: { children: ReactNode }) {
  return <div className={styles.bar}>{children}</div>
}

/**
 * Finding in a drawer's list: a button for the head and the field for the bar, which shows once it
 * is asked for (the button, or `/`) and stays while there is a text. The text is the page's `?q=`,
 * so it is only offered on the page whose list the drawer shows.
 */
export function useDrawerFind(noun: string, here: boolean): useDrawerFind.Result {
  const drawer = useDrawer()
  const [text, setText] = useFindParam()
  const [asked, setAsked] = useState(false)
  const shown = here && (asked || text !== '')
  const ask = () => {
    setAsked(true)
    focusSoon(`[${DRAWER_ATTRIBUTE}] [data-find] input`)
  }
  useSlashKey(() => {
    // Once it shows, the field takes the key itself.
    if (!here || shown || !drawer.shown) return false
    ask()
    return true
  })
  return {
    text: here ? text : '',
    clear: () => setText(''),
    button: here ? (
      <Tooltip content={`Find ${noun}`} side="bottom">
        <IconButton
          label={`Find ${noun}`}
          aria-expanded={shown}
          aria-keyshortcuts="/"
          onClick={() => {
            if (!shown) ask()
            else {
              setAsked(false)
              setText('')
            }
          }}
        >
          <SearchIcon strokeWidth={2} />
        </IconButton>
      </Tooltip>
    ) : null,
    field: shown ? (
      <div data-find="">
        <FindField noun={noun} value={text} onChange={setText} className={styles.find ?? ''} />
      </div>
    ) : null,
  }
}

export namespace useDrawerFind {
  export interface Result {
    /** What to look for; empty while the drawer shows another page's list. */
    text: string
    clear: () => void
    /** For `DrawerHead`'s actions. */
    button: ReactNode
    /** For `DrawerBar`. */
    field: ReactNode
  }
}

/** One quiet line under the title. */
export function DrawerNote({ children }: { children: ReactNode }) {
  return <p className={styles.note}>{children}</p>
}

/**
 * The part that scrolls. The current row is scrolled into view when it changes, and a focus on the
 * row that was current goes along (J and K); a focus that went with its row goes to the current one.
 */
export function DrawerBody({ current = '', children }: DrawerBody.Props) {
  const ref = useRef<HTMLDivElement>(null)
  /** The row already brought into view, or given up on because the person took over. */
  const done = useRef<string | undefined>(undefined)
  // After every render, not only when `current` changes: its row may come with a later answer.
  useEffect(() => {
    if (done.current === current) return
    const row = ref.current?.querySelector('[aria-current]')
    if (!row) return
    done.current = current
    row.scrollIntoView({ block: 'nearest' })
  })
  useRowFocus(ref, current)
  useEffect(() => {
    const body = ref.current
    if (!body) return undefined
    const takeOver = () => {
      done.current = current
    }
    const signs = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const
    for (const sign of signs) body.addEventListener(sign, takeOver, { passive: true })
    return () => {
      for (const sign of signs) body.removeEventListener(sign, takeOver)
    }
  }, [current])
  return (
    <div ref={ref} className={styles.body}>
      {children}
    </div>
  )
}

function useRowFocus(ref: RefObject<HTMLElement | null>, current: string): void {
  /** The row with the focus, and whether it was the current one. */
  const row = useRef<{ element: Element; current: boolean } | undefined>(undefined)
  const shown = useRef(current)
  useEffect(() => {
    const body = ref.current
    if (!body) return undefined
    const onFocusIn = ({ target }: FocusEvent) => {
      const element = target instanceof Element ? target.closest('a') : null
      row.current = element ? { element, current: element.hasAttribute('aria-current') } : undefined
    }
    body.addEventListener('focusin', onFocusIn)
    return () => body.removeEventListener('focusin', onFocusIn)
  }, [ref])
  useEffect(() => {
    const moved = shown.current !== current
    shown.current = current
    const was = row.current
    if (!was) return
    const next = ref.current?.querySelector<HTMLElement>('[aria-current]')
    const active = document.activeElement
    if (was.element.isConnected) {
      if (moved && was.current && active === was.element) next?.focus()
      else if (active === was.element) was.current = was.element.hasAttribute('aria-current')
    } else if (active === null || active === document.body) {
      row.current = undefined
      next?.focus()
    }
  })
}

/** A foldable section. `id` names it in what the person's browser keeps. */
export function DrawerSection({
  id,
  label,
  count,
  startsOpen = true,
  actions,
  children,
}: DrawerSection.Props) {
  const open = useDrawerPrefs().sections[id] ?? startsOpen
  const setSection = useDrawerStore((s) => s.setSection)
  return (
    <NavSection
      label={
        <span>
          {label}
          {count === undefined ? null : <span className={styles.count}> {count}</span>}
        </span>
      }
      open={open}
      onOpenChange={(next) => setSection(id, next)}
      {...(actions ? { actions } : {})}
    >
      {children}
    </NavSection>
  )
}

/** A list of two-line rows. */
export function DrawerList({ label, children }: { label: string; children: ReactNode }) {
  return (
    <ul className={styles.list} aria-label={label}>
      {children}
    </ul>
  )
}

/**
 * A row of work: what it is, then what about it and since when. `unread` draws the square before
 * the title and says so.
 */
export function DrawerRow({
  link,
  current,
  unread,
  lead,
  title,
  detail,
  meta,
  trail,
  top,
  onOpen,
  menu,
}: DrawerRow.Props) {
  const { href, onClick } = useClientLink()(link)
  const row = (
    <a
      href={href}
      onClick={(event) => {
        if (isPlainClick(event)) onOpen?.()
        onClick(event)
      }}
      className={styles.row}
      aria-current={current ? 'true' : undefined}
      data-unread={unread ? '' : undefined}
      data-top={top ? '' : undefined}
    >
      {lead}
      <span className={styles.text}>
        <span className={styles.first}>
          {unread ? (
            <>
              <i className={styles.dot} />
              <span style={visuallyHidden}>Unread. </span>
            </>
          ) : null}
          {title}
        </span>
        <span className={styles.second}>
          <span className={styles.detail}>{detail}</span>
          <span className={styles.meta}>{meta}</span>
        </span>
      </span>
      {trail}
    </a>
  )
  return <li>{menu ? <ContextMenu items={menu}>{row}</ContextMenu> : row}</li>
}

/** Nothing to list: what would be here. */
export function DrawerEmpty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={styles.empty}>
      <h3 className={styles.emptyTitle}>{title}</h3>
      {children ? (
        <Text variant="small" tone="secondary">
          {children}
        </Text>
      ) : null}
    </div>
  )
}

/** A drawer's query: a skeleton while it loads, an error with a retry, then its rows. */
export function DrawerQuery<T>(props: QueryBoundary.Props<T>) {
  // A workspace that isn't there, or isn't theirs: trying again changes nothing, and the page says more.
  const { error } = props.query
  if (error instanceof HttpError && (error.status === 403 || error.status === 404))
    return <DrawerEmpty title="Nothing to show">You can't open this workspace.</DrawerEmpty>
  return <QueryBoundary<T> rows={6} {...props} />
}

export namespace DrawerHead {
  export interface Props {
    title?: string
    /** In place of a title: Settings starts with its way back. */
    lead?: ReactNode
    actions?: ReactNode
  }
}

export namespace DrawerBody {
  export interface Props {
    /** What identifies the current row, so a new one is brought into view. */
    current?: string | undefined
    children: ReactNode
  }
}

export namespace DrawerSection {
  export interface Props {
    id: string
    label: string
    count?: number | undefined
    startsOpen?: boolean
    actions?: ReactNode
    children: ReactNode
  }
}

export namespace DrawerRow {
  export interface Props {
    link: NavigateOptions
    /** What else a click that opens it here does (marks a notification read). */
    onOpen?: () => void
    current?: boolean
    unread?: boolean
    /** A status glyph or an avatar. */
    lead: ReactNode
    title: ReactNode
    detail: ReactNode
    /** An age, "12h over". */
    meta?: ReactNode
    /** A footprint or an assignee. */
    trail?: ReactNode
    /** Its right-click (long-press) menu: what the page's buttons do, for this row. */
    menu?: readonly Menu.Entry[]
    /** The lead lines up with the first line, not the middle. */
    top?: boolean
  }
}
