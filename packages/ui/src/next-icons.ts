import { Clock, Funnel, House, Link, Moon, PanelLeft, SquareCheck } from 'lucide-react'

import { icon } from './icon.js'

/**
 * Icons only the next design draws (next-design.ts). They are apart from `icons.ts`, whose icons are
 * one file that every visitor downloads.
 */
export const HomeIcon = icon(House, 'HomeIcon')
export const ReviewsAreaIcon = icon(SquareCheck, 'ReviewsAreaIcon')
export const TriageIcon = icon(Funnel, 'TriageIcon')
export const DrawerIcon = icon(PanelLeft, 'DrawerIcon')
export const LinkIcon = icon(Link, 'LinkIcon')
export const MoonIcon = icon(Moon, 'MoonIcon')
export const ClockIcon = icon(Clock, 'ClockIcon')
