import { createContext, type ReactNode } from 'react'

/**
 * What the next design's frame puts at the two ends of every page's header: the drawer's button and
 * Copy link. The frame loads only under its switch, so the header takes them from here.
 */
export const HeaderEndsContext = createContext<HeaderEnds | undefined>(undefined)

export interface HeaderEnds {
  start: ReactNode
  end: ReactNode
}
