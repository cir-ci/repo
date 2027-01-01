import type { ReactNode } from 'react'

import { useDesign } from './CirciTheme.tsx'
import { cx } from './cx.ts'

import styles from './StatusIcon.module.css'

export type Status =
  | 'approved'
  | 'auto-approved'
  | 'needs-review'
  | 'processing'
  | 'failed'
  | 'rejected'
  | 'neutral'
  | 'added'
  | 'removed'
  | 'flaky'
  | 'expired'
  | 'no-baseline'
  | 'uploading'

export const STATUS_LABEL: Record<Status, string> = {
  approved: 'Approved',
  'auto-approved': 'Auto-approved',
  'needs-review': 'Needs review',
  processing: 'Processing',
  failed: 'Failed',
  rejected: 'Rejected',
  neutral: 'Unchanged',
  added: 'Added',
  removed: 'Removed',
  flaky: 'Flaky',
  expired: 'Expired',
  'no-baseline': 'No baseline',
  uploading: 'Uploading',
}

/**
 * The processing ring: eight short arcs around the circle. StatusIcon.module.css swells each one
 * in turn (a little thicker and fully opaque, then back), like a loading circle; still, they are
 * the dashed ring. The radius leaves room for the swell inside the 14px box.
 */
const PROCESSING_ARCS: readonly string[] = Array.from({ length: 8 }, (_, i) => {
  const r = 5.75
  const step = (2 * Math.PI) / 8
  // Each arc is a little over half its slot, the rest is the gap.
  const sweep = step * 0.53
  const start = -Math.PI / 2 + i * step + (step - sweep) / 2
  const point = (a: number) =>
    `${(7 + r * Math.cos(a)).toFixed(3)} ${(7 + r * Math.sin(a)).toFixed(3)}`
  return `M${point(start)}A${r} ${r} 0 0 1 ${point(start + sweep)}`
})

/**
 * The next design's shapes (next-design.ts), drawn with a 1.5px line: a failure is an octagon with
 * an exclamation mark, a rejection a cross, added and removed are squares. A state the design has
 * no shape for keeps today's.
 */
const NEXT_GLYPHS: Partial<Record<Status, ReactNode>> = {
  approved: (
    <>
      <circle cx="7" cy="7" r="6.3" fill="currentColor" />
      <path className={styles.cut} d="m4.2 7.2 2 2 3.6-4.2" />
    </>
  ),
  rejected: (
    <>
      <circle cx="7" cy="7" r="6.3" fill="currentColor" />
      <path className={styles.cut} d="m4.9 4.9 4.2 4.2M9.1 4.9 4.9 9.1" />
    </>
  ),
  'needs-review': (
    <>
      <circle cx="7" cy="7" r="5.6" />
      <path d="M7 3.6a3.4 3.4 0 0 1 0 6.8z" fill="currentColor" stroke="none" />
    </>
  ),
  processing: <circle cx="7" cy="7" r="5.6" strokeDasharray="1.2 3.2" />,
  failed: (
    <>
      <path d="M4.4.7h5.2l3.7 3.7v5.2l-3.7 3.7H4.4L.7 9.6V4.4z" fill="currentColor" stroke="none" />
      <path className={styles.cut} d="M7 3.7v3.8M7 10v.05" />
    </>
  ),
  added: <path d="M1.5 1.5h11v11h-11zM7 4.3v5.4M4.3 7h5.4" />,
  removed: <path d="M1.5 1.5h11v11h-11zM4.3 7h5.4" />,
  flaky: (
    <>
      <circle cx="7" cy="7" r="5.6" />
      <path d="M4 7.7c.9-1.9 2-1.9 3-.7s2.1 1.2 3-.7" />
    </>
  ),
  neutral: <circle cx="7" cy="7" r="5.6" />,
  'no-baseline': <circle cx="7" cy="7" r="5.6" strokeDasharray="2.5 2" />,
}

/**
 * A build or snapshot's state as a small glyph: a filled check (approved), half-filled ring
 * (needs review), dashed ring (processing), a check on a dashed ring in grey (auto-approved: nobody decided), filled cross in crimson (failed: the build or
 * screenshot broke), filled disc with one diagonal bar in rose (rejected: a person's decision) or
 * plain ring (unchanged), and a ring with a plus (added), minus (removed) or tilde (flaky).
 * An hourglass in a ring is expired (retention deleted the screenshots: an end state, not a problem); a dashed
 * ring around a dot is no baseline (nothing to compare with yet, review once).
 * An upward arrow in a ring is uploading (the processing color, the arrow rises when motion is allowed).
 * The shape differs per state, so it never relies on colour alone.
 */
export function StatusIcon(props: StatusIcon.Props) {
  const { status, size = 14, label = STATUS_LABEL[status], decorative = false } = props
  const nextGlyph = useDesign() === 'next' ? NEXT_GLYPHS[status] : undefined
  return (
    <svg
      viewBox="0 0 14 14"
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? true : undefined}
      width={size}
      height={size}
      className={cx(styles.root, props.className)}
      data-status={status}
      {...(nextGlyph ? { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 } : {})}
    >
      {nextGlyph ?? <TodayGlyph status={status} />}
    </svg>
  )
}

function TodayGlyph({ status }: { status: Status }) {
  return (
    <>
      {status === 'approved' && (
        <>
          <circle cx="7" cy="7" r="7" fill="currentColor" />
          <path
            className={styles.ink}
            d="M4 7.3l2 2 4-4.3"
            fill="none"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {status === 'auto-approved' && (
        <>
          <circle
            cx="7"
            cy="7"
            r="6.25"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="2.6 2.1"
          />
          <path
            d="M4.3 7.3l1.9 1.9 3.5-3.9"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {status === 'needs-review' && (
        <>
          <circle cx="7" cy="7" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M7 .75a6.25 6.25 0 0 1 0 12.5z" fill="currentColor" />
        </>
      )}
      {status === 'processing' &&
        PROCESSING_ARCS.map((d) => (
          <path
            key={d}
            d={d}
            className={styles.arc}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
        ))}
      {status === 'failed' && (
        <>
          <circle cx="7" cy="7" r="7" fill="currentColor" />
          <path
            className={styles.ink}
            d="M4.7 4.7l4.6 4.6M9.3 4.7l-4.6 4.6"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </>
      )}
      {status === 'rejected' && (
        <>
          <circle cx="7" cy="7" r="7" fill="currentColor" />
          <path
            className={styles.ink}
            d="M3.9 7h6.2"
            strokeWidth="1.8"
            strokeLinecap="round"
            transform="rotate(-45 7 7)"
          />
        </>
      )}
      {status === 'neutral' && (
        <circle cx="7" cy="7" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      )}
      {status === 'added' && (
        <>
          <circle cx="7" cy="7" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M7 4.2v5.6M4.2 7h5.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </>
      )}
      {status === 'removed' && (
        <>
          <circle cx="7" cy="7" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M4.2 7h5.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </>
      )}
      {status === 'flaky' && (
        <>
          <circle cx="7" cy="7" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M4 7.6c1-1.9 2-1.9 3 0s2 1.9 3 0"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </>
      )}
      {status === 'expired' && (
        <>
          <circle cx="7" cy="7" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M5 4h4M5 10h4M5.6 4v.9L7 7 5.6 9.1V10M8.4 4v.9L7 7l1.4 2.1V10"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
      {status === 'no-baseline' && (
        <>
          <circle
            cx="7"
            cy="7"
            r="6.25"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="2.6 2.1"
          />
          <circle cx="7" cy="7" r="1.9" fill="currentColor" />
        </>
      )}
      {status === 'uploading' && (
        <>
          <circle cx="7" cy="7" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path
            className={styles.rise}
            d="M7 10V4.4M4.6 6.7L7 4.3l2.4 2.4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      )}
    </>
  )
}

export namespace StatusIcon {
  export interface Props {
    status: Status
    /** Pixel size of the square glyph. */
    size?: number
    /** Accessible name; defaults to the status's label. */
    label?: string
    /** Hide the glyph from assistive tech, when text beside it already says the same. */
    decorative?: boolean
    className?: string
  }
}
