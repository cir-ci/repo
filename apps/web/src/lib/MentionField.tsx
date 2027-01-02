import { Avatar, SuggestTextarea, Text } from '@circi/ui'
import { type KeyboardEvent, type Ref, useId, useLayoutEffect, useRef, useState } from 'react'

import { insertMention, matchMembers, mentionAt, type Mention, mentionHandle } from './mentions.ts'

/**
 * A textarea with @mention autocomplete, shared by the comment boxes and the region popover.
 * Typing `@` lists matching members in a popup under the field (`SuggestTextarea`, on Base UI's
 * Autocomplete: not clipped by what the field is in, flips above at the edge of the window); ↑ ↓
 * choose, Enter or Tab insert, Esc closes the list (and goes no further, so a popover or dialog
 * around it stays open). The textarea is a combobox over the list, so a screen reader hears the
 * options. Keys the list does not use go to `onKeyDown`.
 */
export function MentionField(props: MentionField.Props) {
  const { members, value, onChange, onKeyDown, inputRef, className, ...rest } = props
  const generated = useId()
  const id = props.id ?? generated
  const [caret, setCaret] = useState(value.length)
  /** Where the caret goes after a pick, once the new text is in the field. */
  const inserted = useRef<number | null>(null)
  const [dismissedAt, setDismissedAt] = useState<number | null>(null)

  const token = mentionAt(value, caret)
  const options = token && dismissedAt !== token.start ? matchMembers(members, token.query) : []
  const suggestions = options.map((m) => ({
    id: m.userId,
    content: (
      <>
        <Avatar type="user" id={m.userId} name={m.name} image={m.image} size={18} />
        <Text>{m.name}</Text>
        <Text variant="small" tone="secondary">
          {m.email}
        </Text>
      </>
    ),
  }))

  function choose(userId: string) {
    const member = options.find((m) => m.userId === userId)
    if (!token || !member) return
    const next = insertMention(value, token, mentionHandle(member, members))
    onChange(next.text)
    setCaret(next.caret)
    inserted.current = next.caret
  }

  // As soon as React has written the new value, and not a frame later: by then the person may have
  // typed on, and the caret would jump back into what they wrote.
  useLayoutEffect(() => {
    const at = inserted.current
    if (at === null) return
    inserted.current = null
    const field = document.getElementById(id)
    if (field instanceof HTMLTextAreaElement) field.setSelectionRange(at, at)
  })

  return (
    <SuggestTextarea
      {...rest}
      id={id}
      inputRef={inputRef}
      className={className}
      listLabel="Members"
      suggestions={suggestions}
      open={token !== null}
      onDismiss={() => {
        if (token) setDismissedAt(token.start)
      }}
      onPick={(picked) => choose(picked.id)}
      value={value}
      onChange={(text, at) => {
        onChange(text)
        setCaret(at)
      }}
      onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
      onKeyDown={onKeyDown}
    />
  )
}

export namespace MentionField {
  export interface Props
    extends
      Omit<
        React.ComponentPropsWithoutRef<'textarea'>,
        'value' | 'onChange' | 'onKeyDown' | 'role' | 'ref'
      >,
      Pick<SuggestTextarea.Props, 'label' | 'hideLabel' | 'description' | 'error' | 'above'> {
    members: readonly Mention.Member[]
    value: string
    onChange: (value: string) => void
    onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void
    inputRef?: Ref<HTMLTextAreaElement> | undefined
  }
}
