import { useDesign } from '@circi/ui'

import logo from './logo.svg'
import mark from './mark.svg'

import styles from './Logo.module.css'

/** The CirCI logo: the maroon tile, or the mark alone in the next design. Decorative unless a name is given; keep the word "CirCI" beside it where a name is needed. */
export function Logo({ size = 24, alt = '', className }: Logo.Props) {
  const next = useDesign() === 'next'
  return (
    <img
      src={next ? mark : logo}
      alt={alt}
      width={size}
      height={size}
      className={className ? `${styles.root} ${className}` : styles.root}
    />
  )
}

export namespace Logo {
  export interface Props {
    /** Width and height in px. */
    size?: number
    alt?: string
    className?: string
  }
}
