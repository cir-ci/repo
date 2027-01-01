import styles from './Footprint.module.css'

const COLUMNS = 24
const ROWS = 15
/** One cell of the drawing, in its 80 by 50 box with a 1px frame. */
const CELL = { width: 78 / COLUMNS, height: 48 / ROWS, gap: 0.6 }

/** The cells of `grid` that are at least `from` and at most `to`, as one path. */
function cells(grid: string, from: number, to: number): string {
  let d = ''
  for (let i = 0; i < COLUMNS * ROWS; i++) {
    const amount = Number(grid[i] ?? 0)
    if (amount < from || amount > to) continue
    const x = 1 + (i % COLUMNS) * CELL.width
    const y = 1 + Math.floor(i / COLUMNS) * CELL.height
    const w = (CELL.width - CELL.gap).toFixed(2)
    d += `M${x.toFixed(2)} ${y.toFixed(2)}h${w}v${(CELL.height - CELL.gap).toFixed(2)}h-${w}z`
  }
  return d
}

/**
 * Where on the page a screenshot changed: 24 by 15 cells, light where little changed and dark where
 * much did. An added or removed screenshot is a dashed frame with a plus or a minus. A picture of
 * what the text beside it says, so it is hidden from assistive technology. Without a footprint (an
 * older build, a screenshot that couldn't be measured) it draws nothing.
 */
export function Footprint({ status, footprint, size = 'sm' }: Footprint.Props) {
  const drawn = status === 'changed' ? footprint?.length === COLUMNS * ROWS : true
  if (!drawn) return null
  return (
    <svg
      className={styles.root}
      viewBox="0 0 80 50"
      aria-hidden="true"
      data-size={size}
      data-status={status}
    >
      <rect className={styles.frame} x="0.5" y="0.5" width="79" height="49" />
      {status === 'changed' && footprint ? (
        <>
          <path className={styles.little} d={cells(footprint, 1, 1)} />
          <path className={styles.much} d={cells(footprint, 2, 9)} />
        </>
      ) : (
        <path className={styles.mark} d={status === 'added' ? 'M40 15v20M30 25h20' : 'M30 25h20'} />
      )}
    </svg>
  )
}

export namespace Footprint {
  export interface Props {
    status: 'changed' | 'added' | 'removed'
    /** 360 digits, row by row: 0 for no change, 1 for a little, 2 to 9 for more. */
    footprint: string | null
    /** `sm` is 48 by 30 (a row of a list), `md` 80 by 50. */
    size?: 'sm' | 'md'
  }
}
