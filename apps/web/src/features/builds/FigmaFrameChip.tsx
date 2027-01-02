import type { Figma } from '@circi/api'
import { Link } from '@circi/ui'

import styles from './FigmaFrameChip.module.css'

/** A small link to the Figma frame this snapshot is linked to, opening it in Figma. */
export function FigmaFrameChip({ frame }: { frame: Figma.Frame }) {
  return (
    <Link
      className={styles.figmaChip}
      href={frame.url}
      target="_blank"
      rel="noopener noreferrer"
      title={frame.frameName ?? 'Open the linked frame in Figma'}
    >
      Figma frame{frame.frameName ? `: ${frame.frameName}` : ''}
    </Link>
  )
}
