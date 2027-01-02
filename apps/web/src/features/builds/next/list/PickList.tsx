import { CheckIcon } from '@circi/ui'
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react'

import styles from './PickList.module.css'

/**
 * A field over a list of choices, in a popover: typing narrows the list, the arrow keys move and
 * Enter picks, while focus stays in the field. Backspace in an empty field goes back (`onBack`).
 */
export function PickList({
  label,
  text,
  onTextChange,
  options,
  onPick,
  onBack,
  emptyText,
  children,
}: PickList.Props) {
  const id = useId()
  const [active, setActive] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  // The values take over from the list of fields, and with it the focus.
  useEffect(() => input.current?.focus({ preventScroll: true }), [])
  const at = Math.min(active, options.length - 1)
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (step !== 0 && options.length > 0) {
      event.preventDefault()
      const next = (at + step + options.length) % options.length
      setActive(next)
      document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const option = options[at]
      if (option) onPick(option.key)
    } else if (event.key === 'Backspace' && text === '' && onBack) {
      event.preventDefault()
      onBack()
    }
  }
  return (
    <div className={styles.root}>
      <input
        ref={input}
        className={styles.input}
        role="combobox"
        aria-label={label}
        aria-expanded="true"
        aria-controls={id}
        aria-activedescendant={at >= 0 ? `${id}-${at}` : undefined}
        aria-autocomplete="list"
        autoComplete="off"
        spellCheck={false}
        placeholder={label}
        value={text}
        onChange={(e) => {
          setActive(0)
          onTextChange(e.target.value)
        }}
        onKeyDown={onKeyDown}
      />
      <div role="listbox" id={id} aria-label={label} className={styles.list}>
        {options.map((option, i) => (
          // The keys are the field's, which keeps the focus (aria-activedescendant).
          // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus
          <div
            key={option.key}
            id={`${id}-${i}`}
            role="option"
            aria-selected={option.checked ?? false}
            className={styles.option}
            data-active={i === at ? '' : undefined}
            onPointerMove={() => setActive(i)}
            onClick={() => onPick(option.key)}
          >
            <span className={styles.icon} aria-hidden="true">
              {option.icon}
            </span>
            <span className={styles.text}>{option.label}</span>
            {option.checked ? <CheckIcon size={14} aria-hidden="true" /> : null}
            {option.count === undefined ? null : (
              <span className={styles.count}>{option.count}</span>
            )}
          </div>
        ))}
      </div>
      {options.length === 0 && emptyText ? (
        <p role="status" className={styles.empty}>
          {emptyText}
        </p>
      ) : null}
      {children}
    </div>
  )
}

export namespace PickList {
  export interface Option {
    key: string
    label: string
    icon?: ReactNode
    count?: number | undefined
    /** The choice in force. */
    checked?: boolean
  }
  export interface Props {
    /** Names the field and the list: "Filter by status". */
    label: string
    text: string
    onTextChange: (text: string) => void
    options: readonly Option[]
    onPick: (key: string) => void
    onBack?: (() => void) | undefined
    emptyText?: ReactNode
    /** Under the list. */
    children?: ReactNode
  }
}
