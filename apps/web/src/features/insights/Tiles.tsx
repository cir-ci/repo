import type { Insights } from '@circi/api'

import { tiles } from './api.ts'
import { Pill } from './Card.tsx'

import styles from './Insights.module.css'

/** The six figures that sum up the range, each with its change. */
export function Tiles({ data, days }: { data: Insights.Report; days: number }) {
  return (
    <ul className={styles.tiles} aria-label="Summary">
      {tiles(data, days).map((t) => (
        <li key={t.id} className={styles.tile}>
          <span className={styles.tileLabel}>{t.title}</span>
          <span className={styles.tileRow}>
            <span className={styles.value}>{t.value}</span>
            <Pill {...t.delta} />
          </span>
          <span className={styles.tileNote}>{t.note}</span>
        </li>
      ))}
    </ul>
  )
}
