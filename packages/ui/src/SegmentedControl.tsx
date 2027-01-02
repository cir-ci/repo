import { Toggle } from '@base-ui/react/toggle'
import { ToggleGroup } from '@base-ui/react/toggle-group'
import type { MouseEventHandler, ReactNode } from 'react'

import { cx } from './cx.ts'

import styles from './SegmentedControl.module.css'

/**
 * A choice between a few views of the same thing (Side by side · Overlay · Diff). Base UI's
 * `ToggleGroup`: the options are `aria-pressed` buttons, arrow keys move between them, and one
 * is always chosen once one is (pressing the chosen one again does nothing). With no `value` none is
 * chosen yet, as for a filter that is not set. `wrap` lets the options flow onto more rows when
 * they do not fit one.
 */
export function SegmentedControl(props: SegmentedControl.Props) {
  return (
    <ToggleGroup
      className={styles.root}
      data-fill={props.fill ? '' : undefined}
      data-wrap={props.wrap ? '' : undefined}
      data-compact={props.compact ? '' : undefined}
      aria-label={props.label}
      value={props.value === undefined ? [] : [props.value]}
      onValueChange={(next) => {
        const [chosen] = next
        if (chosen !== undefined) props.onChange(chosen)
      }}
    >
      {props.options.map((o) => (
        <Toggle key={o.value} value={o.value} className={styles.item}>
          {o.label}
        </Toggle>
      ))}
    </ToggleGroup>
  )
}

export namespace SegmentedControl {
  export interface Option {
    value: string
    /** What the option shows: its name, with a count if it has one. */
    label: ReactNode
  }
  export interface Props {
    options: readonly Option[]
    /** The chosen option; none while undefined. */
    value: string | undefined
    onChange: (value: string) => void
    /** Accessible name of the group. */
    label: string
    /** Stretch to the width of the container, the options sharing it equally. */
    fill?: boolean
    /** Let the options wrap onto further rows instead of widening the control. */
    wrap?: boolean
    /**
     * On a phone only: a filter row that stays one line. The options keep a small height (not the
     * 40px tap size), take a tighter padding, never wrap, and the control scrolls sideways inside
     * itself as a last resort.
     */
    compact?: boolean
  }
}

/**
 * The same control made of links: a page and the pages beside it (Builds, Baselines, Sites). It is a
 * navigation landmark named by `label`, and the page shown is its current one. The next design's;
 * today's pages use `TabList`.
 */
export function SegmentedLinks({ label, items }: SegmentedLinks.Props) {
  return (
    <nav className={styles.root} aria-label={label}>
      {items.map(({ key, label: text, current, ...link }) => (
        <a
          key={key}
          {...link}
          className={cx(styles.item, styles.link)}
          aria-current={current ? 'page' : undefined}
          data-pressed={current ? '' : undefined}
        >
          {text}
        </a>
      ))}
    </nav>
  )
}

export namespace SegmentedLinks {
  export interface Item {
    key: string
    /** What the link shows: its name, with a count if it has one. */
    label: ReactNode
    href: string
    onClick?: MouseEventHandler<HTMLElement>
    /** The page shown now. */
    current?: boolean
  }
  export interface Props {
    /** Names the navigation: "Web App pages". */
    label: string
    items: readonly Item[]
  }
}
