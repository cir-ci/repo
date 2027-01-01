import type { LucideIcon, LucideProps } from 'lucide-react'
import { createElement } from 'react'

export type IconProps = LucideProps

/** A Lucide icon as the app draws it: 16px, hidden from assistive tech unless it has a name. */
export function icon(Glyph: LucideIcon, name: string) {
  function Icon(props: IconProps) {
    return createElement(Glyph, {
      size: 16,
      strokeWidth: 1.75,
      'aria-hidden': props['aria-label'] ? undefined : true,
      ...props,
    })
  }
  Icon.displayName = name
  return Icon
}
