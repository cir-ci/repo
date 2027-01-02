import type { Build, ReviewStatus } from '@circi/api'
import {
  Button,
  DiffModeIcon,
  ExpandLessIcon,
  ExpandMoreIcon,
  FlipIcon,
  IconButton,
  Kbd,
  MinusIcon,
  PlusIcon,
  ScanIcon,
  SegmentedControl,
  SideBySideIcon,
  SliderModeIcon,
  StatusChip,
  Tooltip,
} from '@circi/ui'
import { type MouseEvent, type ReactElement, type ReactNode, useRef } from 'react'

import { DIFF_LABEL, type ShotKind } from '#features/builds/diff-status.ts'
import { needsDecision, shotBadge } from '#features/builds/review-model.ts'
import type { ReviewControls } from '#features/builds/ReviewActions.tsx'
import { type ImageMode, VIEW_MODES } from '#features/builds/search.ts'
import { MODE_OPTIONS } from '#lib/shortcuts.ts'

import styles from './Dock.module.css'

const MODE_ICON: Record<ImageMode, ReactElement> = {
  side: <SideBySideIcon size={16} />,
  diff: <DiffModeIcon size={16} />,
  slider: <SliderModeIcon size={16} />,
}

const isImageMode = (value: string): value is ImageMode => VIEW_MODES.some((m) => m === value)

/** A press this long on Flip is a look: letting go shows this build again. */
const HOLD_MS = 250

/** Under the stage: which screenshot this is, how it is compared, and the decision about it. */
export function Dock(props: Dock.Props) {
  const { shot, kind, review, decision, comparable, area, areas } = props
  return (
    <div className={styles.dock} role="group" aria-label={shot.name}>
      <div className={styles.shot}>
        <span className={styles.joined}>
          <Hint text="Previous screenshot" keys="K">
            <IconButton
              label="Previous screenshot"
              disabled={!props.onPrevious}
              onClick={props.onPrevious}
            >
              <ExpandLessIcon />
            </IconButton>
          </Hint>
          <Hint text="Next screenshot" keys="J">
            <IconButton label="Next screenshot" disabled={!props.onNext} onClick={props.onNext}>
              <ExpandMoreIcon />
            </IconButton>
          </Hint>
        </span>
        <span className={styles.name}>
          <b title={shot.name}>{shot.name}</b>
          <span>{changeText(shot, kind)}</span>
        </span>
      </div>
      <div className={styles.view}>
        {comparable ? (
          <>
            <SegmentedControl
              label="Compare"
              options={MODE_OPTIONS.map((o) => ({
                value: o.value,
                label: (
                  <span className={styles.mode}>
                    {MODE_ICON[o.value]}
                    <span className={styles.label}>{o.label}</span>
                  </span>
                ),
              }))}
              value={props.mode}
              onChange={(mode) => {
                if (isImageMode(mode)) props.onMode(mode)
              }}
            />
            <FlipButton flip={props.flip} onFlip={props.onFlip} />
            {areas > 0 ? (
              <Hint text="Next changed area" keys="N">
                <Button variant="ghost" className={styles.areas} onClick={props.onNextArea}>
                  <ScanIcon size={16} />
                  {area === undefined ? (
                    <span>
                      {areas}
                      <span className={styles.label}> {areas === 1 ? 'area' : 'areas'}</span>
                    </span>
                  ) : (
                    `${area + 1} of ${areas}`
                  )}
                </Button>
              </Hint>
            ) : null}
          </>
        ) : null}
        {shot.status === 'failed' ? null : (
          <span className={`${styles.joined} ${styles.zoom}`} role="group" aria-label="Zoom">
            <IconButton label="Zoom out" onClick={(e) => props.onZoom(-1, e)}>
              <MinusIcon />
            </IconButton>
            <Hint text="Fit, or the real size" keys="Z">
              <Button variant="ghost" onClick={(e) => props.onZoom(0, e)}>
                {props.zoom === 'fit' ? 'Fit' : `${props.zoom}%`}
              </Button>
            </Hint>
            <IconButton label="Zoom in" onClick={(e) => props.onZoom(1, e)}>
              <PlusIcon />
            </IconButton>
          </span>
        )}
      </div>
      <div className={styles.decision}>
        {!needsDecision(shot) || !(review.canApprove || review.canReject) ? (
          decision !== 'pending' && needsDecision(shot) ? (
            <Verdict shot={shot} decision={decision} undo={props.undo} />
          ) : (
            <span className={styles.none}>No decision needed</span>
          )
        ) : (
          <>
            {decision === 'pending' ? null : (
              <Verdict shot={shot} decision={decision} undo={props.undo} />
            )}
            <span
              className={decision === 'pending' ? `${styles.joined} ${styles.both}` : styles.one}
            >
              {review.canReject ? (
                // The key: a focused button goes with the screenshot it was drawn for.
                <Button
                  key={`reject-${review.handovers}-${shot.name}`}
                  variant={decision === 'pending' ? 'ghost' : 'secondary'}
                  aria-label="Reject this screenshot"
                  onClick={review.askReject}
                >
                  Reject <Kbd>R</Kbd>
                </Button>
              ) : null}
              {review.canApprove ? (
                <Button
                  key={`approve-${review.handovers}-${shot.name}`}
                  variant={decision === 'pending' ? 'primary' : 'secondary'}
                  aria-label="Approve this screenshot"
                  aria-disabled={props.waiting ? true : undefined}
                  onClick={review.approve}
                >
                  Approve <Kbd>A</Kbd>
                </Button>
              ) : null}
            </span>
          </>
        )}
      </div>
    </div>
  )
}

/** "4.1% changed", "800 × 600 to 800 × 640", or what the screenshot is ("Added"). */
function changeText(shot: Build.DiffItem, kind: ShotKind): string {
  const { base, head } = shot
  if (shot.status !== 'changed') return DIFF_LABEL[kind]
  if (shot.sizeChanged && base?.width && head?.width)
    return `${base.width} × ${base.height} to ${head.width} × ${head.height}`
  const badge = shotBadge(shot)
  return badge ? `${badge} changed` : DIFF_LABEL[kind]
}

function Verdict({ shot, decision, undo }: Verdict.Props) {
  const by = shot.review?.reviewer?.name
  return (
    <span className={styles.verdict}>
      <StatusChip status={decision === 'rejected' ? 'rejected' : 'approved'}>
        {decision === 'rejected' ? 'Rejected' : 'Approved'}
      </StatusChip>
      {by ? <span className={styles.by}>by {by}</span> : null}
      {undo ? (
        <Button
          variant="ghost"
          className={styles.undo}
          aria-label={undo.count > 1 ? undefined : 'Undo this decision'}
          onClick={undo.run}
        >
          {undo.count > 1 ? `Undo all ${undo.count}` : 'Undo'}
        </Button>
      ) : null}
    </span>
  )
}

namespace Verdict {
  export interface Props {
    shot: Build.DiffItem
    decision: ReviewStatus
    undo: Dock.Props['undo']
  }
}

/** Press and hold to look at the baseline, or press once to keep it there. */
function FlipButton({ flip, onFlip }: { flip: boolean; onFlip: (on: boolean) => void }) {
  const pressed = useRef<number>(undefined)
  return (
    <Hint text="Hold to see the baseline in place" keys="Space">
      <Button
        variant="ghost"
        aria-label="Flip to the baseline"
        aria-pressed={flip}
        className={styles.flip}
        onPointerDown={(event) => {
          if (event.button !== 0 || flip) return
          pressed.current = event.timeStamp
          onFlip(true)
        }}
        onClick={(event) => {
          const since = pressed.current
          pressed.current = undefined
          // The press already flipped it; only a long one flips back.
          if (since === undefined) onFlip(!flip)
          else if (event.timeStamp - since > HOLD_MS) onFlip(false)
        }}
        onPointerLeave={() => {
          if (pressed.current === undefined) return
          pressed.current = undefined
          onFlip(false)
        }}
      >
        <FlipIcon size={16} />
        <span className={styles.label}>Flip</span>
      </Button>
    </Hint>
  )
}

/** A control's tooltip with its key. */
export function Hint({ text, keys, children }: Hint.Props) {
  return (
    <Tooltip
      content={
        <>
          {text} <Kbd>{keys}</Kbd>
        </>
      }
    >
      {children}
    </Tooltip>
  )
}

export namespace Hint {
  export interface Props {
    text: ReactNode
    keys: string
    children: ReactElement<Record<string, unknown>>
  }
}

export namespace Dock {
  export interface Props {
    shot: Build.DiffItem
    kind: ShotKind
    /** The decision on it, or the build's as a whole. */
    decision: ReviewStatus
    /** Takes the decision back, while the server still does; `count` is how many it was about. */
    undo: { count: number; run: () => void } | undefined
    /** The images are still loading: Approve only says so. */
    waiting: boolean
    review: ReviewControls
    comparable: boolean
    mode: ImageMode
    onMode: (mode: ImageMode) => void
    flip: boolean
    onFlip: (on: boolean) => void
    /** How many changed areas there are to step through, and the one in focus. */
    areas: number
    area: number | undefined
    onNextArea: (event: MouseEvent) => void
    /** In percent of the real size. */
    zoom: number | 'fit'
    onZoom: (step: -1 | 0 | 1, event: MouseEvent) => void
    /** Absent at the first and last screenshot. */
    onPrevious: ((event: MouseEvent) => void) | undefined
    onNext: ((event: MouseEvent) => void) | undefined
  }
}
