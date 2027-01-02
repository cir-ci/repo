import { Tabs } from '@base-ui/react/tabs'
import { type ReactNode, useLayoutEffect, useRef } from 'react'

import { cx } from './cx.ts'
import { Tooltip } from './Tooltip.tsx'

import styles from './TabList.module.css'

/**
 * Scrolls a row that is wider than its box to the tab at `index`. Only the row: `scrollIntoView`
 * could move the page too.
 */
function showTab(list: HTMLElement, index: number) {
  const tab = list.querySelectorAll('[role=tab]')[index]
  if (!tab || list.scrollWidth <= list.clientWidth) return
  const [box, own] = [list.getBoundingClientRect(), tab.getBoundingClientRect()]
  if (own.left < box.left) list.scrollLeft += own.left - box.left
  else if (own.right > box.right) list.scrollLeft += own.right - box.right
}

/**
 * Tabs over one panel, on Base UI's `Tabs`: a `tablist` of `tab` buttons (arrow keys move and
 * choose, wrapping; Home / End jump) and the `tabpanel` they control, named by the chosen tab. The
 * chosen tab is underlined by a `Tabs.Indicator` that slides to it. `size="sm"` is the tighter
 * row of a side panel; a tab's `label` may carry a count.
 */
export function TabList<T extends string>({
  label,
  tabs,
  value,
  onChange,
  size = 'md',
  flush = false,
  className,
  panelClassName,
  children,
}: TabList.Props<T>) {
  const list = useRef<HTMLDivElement>(null)
  const selected = tabs.findIndex((tab) => tab.value === value)
  useLayoutEffect(() => {
    if (list.current) showTab(list.current, selected)
  }, [selected])
  return (
    <Tabs.Root
      value={value}
      onValueChange={(next) => {
        const chosen = tabs.find((t) => t.value === next)
        if (chosen) onChange(chosen.value)
      }}
      className={cx(styles.root, className)}
    >
      <Tabs.List
        ref={list}
        aria-label={label}
        activateOnFocus
        className={styles.list}
        data-size={size === 'sm' ? 'sm' : undefined}
        data-flush={flush || undefined}
      >
        {tabs.map((tab) => {
          const item = (
            <Tabs.Tab key={tab.value} value={tab.value} className={styles.tab}>
              {tab.label}
            </Tabs.Tab>
          )
          return tab.tooltip ? (
            <Tooltip key={tab.value} content={tab.tooltip}>
              {item}
            </Tooltip>
          ) : (
            item
          )
        })}
        <Tabs.Indicator className={styles.indicator} />
      </Tabs.List>
      <Tabs.Panel value={value} className={cx(styles.panel, panelClassName)}>
        {children}
      </Tabs.Panel>
    </Tabs.Root>
  )
}

export namespace TabList {
  export interface Tab<T extends string> {
    value: T
    label: ReactNode
    /** A tooltip on the tab: for a tab that shows only an icon. */
    tooltip?: string
  }
  export interface Props<T extends string> {
    label: string
    tabs: readonly Tab<T>[]
    value: T
    onChange: (value: T) => void
    /** `sm` is the tighter row of a side panel. */
    size?: 'md' | 'sm'
    /** Starts where the panel starts, for tabs inside a form or a dialog (the next design only). */
    flush?: boolean
    className?: string
    /** Added to the panel the tabs control. */
    panelClassName?: string
    children: React.ReactNode
  }
}
