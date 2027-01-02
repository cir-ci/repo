import type { Build } from '@circi/api'
import { ArrowRightIcon, Button, Kbd, OfflineIcon, StatusIcon, TextArea } from '@circi/ui'
import { useEffect, useRef, useState } from 'react'

import { decidedMessage } from '#features/builds/api/index.ts'
import { buildHeading } from '#features/builds/build-title.ts'
import type { ReviewControls } from '#features/builds/ReviewActions.tsx'
import { isSubmitKey } from '#lib/shortcuts.ts'
import type { ReviewQueueStore } from '#lib/stores/review-queue-store.ts'
import { useClientLink } from '#lib/use-client-link.ts'
import { useOnline } from '#lib/use-online.ts'

import styles from './OverStage.module.css'

/** Why a screenshot is rejected, asked beside the picture it is about. */
export function RejectForm({ review, hint, reason, onReason, onCancel }: RejectForm.Props) {
  const name = review.rejectName ?? ''
  const [missing, setMissing] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => field.current?.focus(), [])
  const text = reason.trim()
  const send = () => {
    if (review.reasonRequired && text === '') {
      setMissing(true)
      field.current?.focus()
    } else {
      review.rejectNow(text)
      onReason(name, '')
    }
  }
  return (
    // A dialog beside the page, not over it: the screenshot stays in view and the keys in the form.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <form
      role="dialog"
      aria-labelledby="reject-title"
      className={styles.reject}
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onCancel()
        else if (isSubmitKey(event)) send()
        else return
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      <h2 id="reject-title">
        Why are you rejecting <b>{review.rejectName}</b>?
      </h2>
      <TextArea
        label={review.reasonRequired ? 'Reason' : 'Reason (optional)'}
        inputRef={field}
        rows={3}
        value={reason}
        placeholder={hint}
        aria-required={review.reasonRequired ? true : undefined}
        error={missing && text === '' ? 'Say why you are rejecting it.' : undefined}
        onChange={(event) => onReason(name, event.target.value)}
      />
      <div className={styles.actions}>
        <Button variant="ghost" onClick={onCancel}>
          Cancel <Kbd>Esc</Kbd>
        </Button>
        <Button type="submit" variant="primary">
          Reject screenshot <Kbd>⌘↵</Kbd>
        </Button>
      </div>
    </form>
  )
}

/** What happens after the last decision: how the build ended, and the next review in the queue. */
export function DoneBar({ build, total, rejected, next, onNext }: DoneBar.Props) {
  const clientLink = useClientLink()
  return (
    <div className={styles.done} role="status" data-toasts="raise">
      <StatusIcon status={rejected > 0 ? 'rejected' : 'approved'} decorative />
      <span>
        <b>{total > 1 ? `All ${total} reviewed` : 'Reviewed'}</b>
        {rejected > 0 ? ` ${rejected} rejected` : ''}
      </span>
      <span className={styles.grow} />
      {next ? (
        <Button
          variant="ghost"
          {...clientLink({
            to: '/$workspace/$project/builds/$number',
            params: {
              workspace: next.workspace,
              project: next.project,
              number: String(next.number),
            },
          })}
          onClick={(event) => {
            event.preventDefault()
            onNext(next)
          }}
        >
          <span className={styles.next}>Next: {buildHeading(next.number, next.title)}</span>
          <ArrowRightIcon size={16} />
        </Button>
      ) : build.reviewStatus === 'pending' ? null : (
        <span>Nothing else needs your review</span>
      )}
    </div>
  )
}

/** More screenshots than this that changed since share one line. */
const MANY = 3

/** That nothing is being saved: no connection, or decisions the server didn't take. */
export function SaveBar({ review, onOpen }: SaveBar.Props) {
  const online = useOnline()
  const { failed, changedSince } = review
  const changed = new Set(changedSince.map((c) => c.name))
  const left = failed.flatMap((f) => {
    const names = f.names.filter((name) => !changed.has(name))
    return names.length > 0 ? [{ ...f, names }] : []
  })
  const [first] = left
  return (
    <>
      {online && !first ? null : (
        <div className={styles.save} role="group" aria-label="Not saved">
          <OfflineIcon size={16} />
          <span>
            {online ? null : (
              <>
                <b>You're offline.</b> You can look around, but decisions and comments aren't
                saved.{' '}
              </>
            )}
            {first ? (
              <b>
                {left.length > 1
                  ? `${left.length} decisions weren't saved`
                  : `Not saved: ${decidedMessage(first.decision, first.names)}`}
              </b>
            ) : null}
          </span>
          <span className={styles.grow} />
          {first ? (
            <>
              <Button
                variant="ghost"
                onClick={() => review.dismissFailed(left.flatMap((f) => f.names))}
              >
                Dismiss
              </Button>
              <Button loading={review.retrying} onClick={review.retry}>
                Try again
              </Button>
            </>
          ) : null}
        </div>
      )}
      {changedSince.length > MANY ? (
        <div className={styles.save} role="group" aria-label="Changed since">
          <StatusIcon status="needs-review" decorative />
          <span>
            <b>{changedSince.length} screenshots changed</b> after you decided them. Your decisions
            weren't saved.
          </span>
          <span className={styles.grow} />
          <Button onClick={() => review.dismissFailed(changedSince.map((c) => c.name))}>
            Dismiss
          </Button>
        </div>
      ) : null}
      {(changedSince.length > MANY ? [] : changedSince).map(({ name, decision, what }) => (
        <div key={name} className={styles.save} role="group" aria-label={`Changed since: ${name}`}>
          <StatusIcon status="needs-review" decorative />
          <span>
            <b>
              {name} {what}
            </b>{' '}
            after you {decision} it. Your decision wasn't saved.
          </span>
          <span className={styles.grow} />
          <Button variant="ghost" onClick={() => review.dismissFailed([name])}>
            Dismiss
          </Button>
          <Button onClick={() => onOpen(name)}>Look again</Button>
        </div>
      ))}
    </>
  )
}

export namespace SaveBar {
  export interface Props {
    review: ReviewControls
    /** Shows a screenshot that changed since, to decide it again. */
    onOpen: (name: string) => void
  }
}

export namespace RejectForm {
  export interface Props {
    review: ReviewControls
    /** What was typed for this screenshot so far; the page keeps it. */
    reason: string
    onReason: (name: string, reason: string) => void
    /** Who reads the reason. */
    hint: string
    onCancel: () => void
  }
}

export namespace DoneBar {
  export interface Props {
    build: Pick<Build.ListItem, 'reviewStatus'>
    total: number
    rejected: number
    next: ReviewQueueStore.Build | undefined
    onNext: (build: ReviewQueueStore.Build) => void
  }
}
