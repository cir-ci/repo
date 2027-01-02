import { PaneTabs, Text, visuallyHidden } from '@circi/ui'
import type { NavigateOptions } from '@tanstack/react-router'
import type { ReactNode } from 'react'

import { isPlainClick, useClientLink } from '#lib/use-client-link.ts'

import { useDrawer } from './use-drawer.ts'

import styles from './QueueParts.module.css'

/**
 * What the pages beside a queue's drawer (Inbox, Reviews, Triage) are made of: the bar of actions
 * under the header, and the article about the one item that is selected.
 */

/**
 * The actions on the selected item, in the row under the header. Give it the item's ID as `id`: a
 * focused button and an open menu then go with their item and never act on the next one.
 */
export function QueueBar({ id, label, children }: QueueBar.Props) {
  return (
    <PaneTabs>
      <div key={id} role="group" aria-label={label} className={styles.bar}>
        {children}
      </div>
    </PaneTabs>
  )
}

/** Takes the room between the two ends of the bar. */
export const QueueBarSpace = () => <span className={styles.grow} />

/** A key's hint that only shows where there is room (`narrow`: also on a tablet), never on a phone. */
export function KeyHint({ narrow = false, children }: { narrow?: boolean; children: ReactNode }) {
  return <span className={narrow ? styles.hint : styles.wideHint}>{children}</span>
}

/** The selected item. `id` is what J and K go by: its heading takes the focus when the item changes. */
export function QueueArticle({ id, wide = false, children }: QueueArticle.Props) {
  return (
    <article key={id} className={styles.article} data-wide={wide ? '' : undefined}>
      {children}
    </article>
  )
}

/** The article's first lines: a face or a glyph, the title, what it belongs to, and its state. */
export function QueueHead({ id, lead, title, children, status }: QueueHead.Props) {
  return (
    <header className={styles.head}>
      {lead}
      <div className={styles.headText}>
        <h2 className={styles.title} tabIndex={-1} data-row-id={id}>
          {title}
        </h2>
        <div className={styles.about}>{children}</div>
      </div>
      {status ? <div className={styles.status}>{status}</div> : null}
    </header>
  )
}

/** A bordered box with a title line. */
export function QueuePanel({ title, note, label, children }: QueuePanel.Props) {
  return (
    <section className={styles.panel} {...(label ? { 'aria-label': label } : {})}>
      <div className={styles.panelHead}>
        <h3 className={styles.panelTitle}>{title}</h3>
        {note ? <span className={styles.panelNote}>{note}</span> : null}
      </div>
      {children}
    </section>
  )
}

/** Names and values, one pair a line; a pair that is `null` is left out. */
export function QueueFacts({ rows, inset = false }: QueueFacts.Props) {
  return (
    <dl className={styles.facts} data-inset={inset ? '' : undefined}>
      {rows
        .filter((row) => row !== null)
        .map(([name, value]) => (
          <div key={name} className={styles.fact}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  )
}

/** Screenshots side by side, each a link to itself in its build. */
export function ShotGrid({ label, children, columns = 1 }: ShotGrid.Props) {
  return (
    <ul className={styles.shots} aria-label={label} data-columns={columns}>
      {children}
    </ul>
  )
}

export function ShotCell({ link, lead, name, figure, onOpen, children }: ShotCell.Props) {
  const { href, onClick } = useClientLink()(link)
  return (
    <li className={styles.shot}>
      <a
        href={href}
        onClick={(event) => {
          if (isPlainClick(event)) onOpen?.()
          onClick(event)
        }}
        className={styles.shotLink}
      >
        <span className={styles.shotHead}>
          {lead}
          <span className={styles.shotName}>{name}</span>
          <span className={styles.shotFigure}>{figure}</span>
        </span>
        {children}
      </a>
    </li>
  )
}

/** What someone wrote, with who and when. */
export function QueueQuote({ lead, who, children }: QueueQuote.Props) {
  return (
    <blockquote className={styles.quote}>
      {lead}
      <div className={styles.quoteText}>
        <div className={styles.quoteWho}>{who}</div>
        <p className={styles.quoteBody}>{children}</p>
      </div>
    </blockquote>
  )
}

/** Something to know before anything else: a failure's message. */
export function QueueCallout({ lead, children }: { lead: ReactNode; children: ReactNode }) {
  return (
    <div className={styles.callout}>
      {lead}
      <div>{children}</div>
    </div>
  )
}

/** Room kept for what is still loading, so the lines under it don't jump; says so once. */
export function QueueLoading({ label }: { label: string }) {
  return (
    <div className={styles.loading}>
      <span style={visuallyHidden}>{label}</span>
    </div>
  )
}

/** A part that couldn't be loaded, in its place: the rest of the page stays usable. */
export function QueuePartError({ children, onRetry }: QueuePartError.Props) {
  return (
    <Text variant="small" tone="secondary" role="status">
      {children}{' '}
      <button type="button" className={styles.retry} onClick={onRetry}>
        Try again
      </button>
    </Text>
  )
}

/** What a phone says before an item is chosen: how much there is, and the way to the list. */
export function useOpenList(): useOpenList.Result {
  const drawer = useDrawer()
  return {
    phone: drawer.size === 'phone',
    openList: () => drawer.openSheet(drawer.page),
  }
}

export namespace useOpenList {
  export interface Result {
    phone: boolean
    openList: () => void
  }
}
export namespace QueueBar {
  export interface Props {
    id: string
    /** What the buttons are for: "Notification actions". */
    label: string
    children: ReactNode
  }
}
export namespace QueueArticle {
  export interface Props {
    id: string
    /** 1080px instead of 920px. */
    wide?: boolean
    children: ReactNode
  }
}
export namespace QueueHead {
  export interface Props {
    id: string
    lead: ReactNode
    title: ReactNode
    /** The quiet line under the title. */
    children?: ReactNode
    status?: ReactNode
  }
}
export namespace QueuePanel {
  export interface Props {
    title: ReactNode
    note?: ReactNode
    label?: string
    children: ReactNode
  }
}
export namespace QueueFacts {
  export interface Props {
    rows: readonly (readonly [name: string, value: ReactNode] | null)[]
    /** Inside a panel. */
    inset?: boolean
  }
}
export namespace ShotGrid {
  export interface Props {
    label: string
    columns?: 1 | 2
    children: ReactNode
  }
}
export namespace ShotCell {
  export interface Props {
    link: NavigateOptions
    lead: ReactNode
    name: string
    /** "0.42%", "Added". */
    figure: ReactNode
    onOpen?: () => void
    children: ReactNode
  }
}
export namespace QueueQuote {
  export interface Props {
    lead: ReactNode
    who: ReactNode
    children: ReactNode
  }
}
export namespace QueuePartError {
  export interface Props {
    children: ReactNode
    onRetry: () => void
  }
}
