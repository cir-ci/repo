import {
  ArrowLeftRight,
  Clock,
  createLucideIcon,
  Funnel,
  House,
  LayoutGrid,
  Link,
  List,
  Moon,
  PanelLeft,
  PanelRight,
  SquareCheck,
  Trash2,
  WifiOff,
} from 'lucide-react'

import { icon } from './icon.js'

// The ways to compare are the design's own drawings: Lucide has no such set.
const SideBySide = createLucideIcon('side-by-side', [
  ['rect', { x: 3.75, y: 4.5, width: 6.75, height: 15, key: 'a' }],
  ['rect', { x: 13.5, y: 4.5, width: 6.75, height: 15, key: 'b' }],
])
const DiffMode = createLucideIcon('diff-mode', [
  ['rect', { x: 3.75, y: 3.75, width: 16.5, height: 16.5, key: 'a' }],
  ['rect', { x: 7.5, y: 7.5, width: 4.5, height: 4.5, key: 'b' }],
  ['rect', { x: 13.5, y: 13.5, width: 3, height: 3, key: 'c' }],
])
const SliderMode = createLucideIcon('slider-mode', [
  ['rect', { x: 3.75, y: 4.5, width: 16.5, height: 15, key: 'a' }],
  ['path', { d: 'M12 2.25v19.5M7.5 9.75 5.7 12l1.8 2.25M16.5 9.75l1.8 2.25-1.8 2.25', key: 'b' }],
])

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
export const TrashIcon = icon(Trash2, 'TrashIcon')
export const OverviewIcon = icon(LayoutGrid, 'OverviewIcon')
export const SideBySideIcon = icon(SideBySide, 'SideBySideIcon')
export const DiffModeIcon = icon(DiffMode, 'DiffModeIcon')
export const SliderModeIcon = icon(SliderMode, 'SliderModeIcon')
export const FlipIcon = icon(ArrowLeftRight, 'FlipIcon')
export const DetailsIcon = icon(PanelRight, 'DetailsIcon')
export const ListIcon = icon(List, 'ListIcon')
export const OfflineIcon = icon(WifiOff, 'OfflineIcon')
