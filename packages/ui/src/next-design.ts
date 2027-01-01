import type { ColorScheme, Palette } from './theme.ts'
import { palettes } from './theme.ts'

/**
 * The next design, behind one switch that is off for everyone.
 *
 * The switch is the attribute `data-circi-design="next"` on `<html>`. While it is there:
 *
 * - `global.css` gives the same `--circi-…` variables the values below (`tokens-css.ts` writes them
 *   under that attribute), so everything drawn from tokens follows, and adds the new ones
 *   (`nextScale`, `nextExtras`), which exist only under the switch;
 * - a component whose shape changes has a block at the end of its stylesheet,
 *   `:where(:root[data-circi-design='next']) { … }`. `:where` adds no specificity: the block wins
 *   over the rules above it by order, and a class a page passes in wins exactly as it does today.
 *
 * Without the attribute none of those rules match, so nothing changes.
 *
 * Who sets it: the dashboard's `index.html`, before the first paint, when localStorage has
 * `circi-design` = `next` (`localStorage.setItem('circi-design', 'next')` and reload; remove the
 * key to go back). Tests and previews pass `<CirciTheme design="next">`. Code that must draw
 * something else, not only style it, asks `useDesign()`.
 *
 * When the design ships, these values move into `theme.ts`, the blocks replace the rules above
 * them, and this file goes.
 */
export const DESIGN_ATTRIBUTE = 'data-circi-design'

/** The localStorage key that turns the next design on, with the value `next`. */
export const DESIGN_STORAGE_KEY = 'circi-design'

export type Design = 'current' | 'next'

/** The design in force, from `<html>`. */
export const activeDesign = (): Design =>
  typeof document !== 'undefined' &&
  document.documentElement.getAttribute(DESIGN_ATTRIBUTE) === 'next'
    ? 'next'
    : 'current'

const light: Palette = {
  brand: palettes.light.brand,
  /** `chrome` is behind the pane (rail, drawers); `panel` is the pane, where the work is. */
  surface: {
    chrome: '#f2f2f3',
    panel: '#ffffff',
    raised: '#ffffff',
    overlay: '#ffffff',
    highest: '#ececef',
  },
  text: { primary: '#18181b', secondary: '#515157', tertiary: '#5f5f66' },
  /** Ink is the only accent: it fills the one primary action of an area. */
  accent: {
    main: '#121214',
    text: '#121214',
    onAccent: '#ffffff',
    hover: '#121214',
    subtle: '#ececef',
  },
  state: {
    approved: '#0f7a3d',
    review: '#8f5b00',
    reviewText: '#8f5b00',
    processing: '#2f5fc4',
    failed: '#c4310b',
    failedFill: '#dc836d',
    rejected: '#b3246f',
    added: '#4d6c00',
    removed: '#8a4b2a',
    flaky: '#7240c4',
    approvedText: '#0f7a3d',
    failedText: '#c4310b',
    rejectedText: '#b3246f',
  },
  project: palettes.light.project,
  region: palettes.light.region,
  /** `subtle` is the one hairline; `strong` outlines a control (3:1). */
  line: { subtle: '#e5e5e8', strong: '#85858c' },
  action: { hover: '#f6f6f7', selected: '#ececef' },
  other: {
    /** Comment pins and boxes. */
    annotation: '#2563c9',
    annotationText: '#ffffff',
    regionInk: palettes.light.other.regionInk,
    avatarText: '#18181b',
    tileText: palettes.light.other.tileText,
    glow: 'transparent',
    scrim: '#0000003d',
    shadowPopup: '0 1px 2px #0000000f, 0 12px 32px -8px #0000002e',
    /** Under a screenshot. */
    stage: '#ededef',
  },
}

const dark: Palette = {
  brand: palettes.dark.brand,
  surface: {
    chrome: '#0a0a0b',
    panel: '#121214',
    raised: '#121214',
    overlay: '#19191c',
    highest: '#242428',
  },
  text: { primary: '#ededee', secondary: '#acacb3', tertiary: '#8d8d95' },
  accent: {
    main: '#f3f3f4',
    text: '#f3f3f4',
    onAccent: '#0d0d0e',
    hover: '#f3f3f4',
    subtle: '#242428',
  },
  state: {
    approved: '#4fc27c',
    review: '#e8b43a',
    reviewText: '#e8b43a',
    processing: '#8bacf7',
    failed: '#ff7350',
    failedFill: '#a04c38',
    rejected: '#f27bb5',
    added: '#a7ca52',
    removed: '#d69a76',
    flaky: '#b99bf7',
    approvedText: '#4fc27c',
    failedText: '#ff7350',
    rejectedText: '#f27bb5',
  },
  project: palettes.dark.project,
  region: palettes.dark.region,
  line: { subtle: '#29292d', strong: '#6f6f77' },
  action: { hover: '#19191c', selected: '#242428' },
  other: {
    annotation: '#6ea3ff',
    annotationText: '#0a0a0b',
    regionInk: palettes.dark.other.regionInk,
    avatarText: '#ededee',
    tileText: palettes.dark.other.tileText,
    glow: 'transparent',
    scrim: '#00000085',
    shadowPopup: '0 1px 2px #0006, 0 16px 40px -8px #000000b3',
    stage: '#1b1b1e',
  },
}

/** The next design's values for today's tokens. */
export const nextPalettes: Record<ColorScheme, Palette> = { dark, light }

/** Colors today's theme has no token for. */
export const nextExtras = {
  light: {
    /** Table heads and quiet fills. */
    '--circi-fill-quiet': '#f6f6f7',
    /**
     * Hover and selection on the chrome (rail, drawers), where the pane's would not show. On the
     * selected one a state's word is in the text color, with the state in its glyph: in light the
     * state colors are under 4.5:1 there.
     */
    '--circi-chrome-hover': '#e9e9eb',
    '--circi-chrome-selected': '#e2e2e5',
    '--circi-code': '#f3f3f4',
    /** Changed pixels: footprint, seam, area outline. Never a state. */
    '--circi-diff': '#e4002b',
    '--circi-diff-soft': '#e4002b2e',
  },
  dark: {
    '--circi-fill-quiet': '#18181b',
    '--circi-chrome-hover': '#161618',
    '--circi-chrome-selected': '#212125',
    '--circi-code': '#0a0a0b',
    '--circi-diff': '#ff3b52',
    '--circi-diff-soft': '#ff3b5238',
  },
} satisfies Record<ColorScheme, Record<string, string>>

/**
 * Measured in Chromium: Libre Franklin's text is 103.2% as wide as Arial's, its ascent 0.966em and its
 * descent 0.246em (divided by that scale here). A font of the device: nothing is downloaded.
 * Known: one scale for every weight, so semibold text is about 2.4% too narrow until the font arrives.
 */
export const nextFallbackFont = `@font-face {
  font-family: 'Libre Franklin Fallback';
  src: local('Arial'), local('Liberation Sans'), local('Arimo');
  size-adjust: 103.2%;
  ascent-override: 93.6%;
  descent-override: 23.8%;
  line-gap-override: 0%;
}
`

/** Type, spacing, sizes, corners and motion: the same in both schemes. */
export const nextScale = {
  /**
   * All text. The font arrives after the page's script, so until then its text is drawn in
   * `Libre Franklin Fallback`: Arial scaled to the same widths and line (`nextFallbackFont`).
   */
  '--circi-font-sans':
    '"Libre Franklin Variable", "Libre Franklin Fallback", system-ui, sans-serif',
  /** A page's main title and big numbers, with the stretch and weight below. */
  '--circi-font-display': '"Anybody Variable", Anybody, "Arial Narrow", Impact, sans-serif',
  '--circi-display-stretch': '76%',
  '--circi-display-weight': '750',
  '--circi-text-title': '24px',
  '--circi-text-figure': '40px',
  '--circi-text-heading': '15px',
  '--circi-text-body': '13px',
  '--circi-text-detail': '12px',
  /** Keys and initials only. */
  '--circi-text-key': '11px',
  '--circi-space-1': '4px',
  '--circi-space-2': '8px',
  '--circi-space-3': '12px',
  '--circi-space-4': '16px',
  '--circi-space-5': '24px',
  '--circi-space-6': '40px',
  '--circi-space-7': '64px',
  '--circi-space-8': '104px',
  /** Heights: a control in the app, a field, and a control on touch or a page of its own (sign-in). */
  '--circi-control': '28px',
  '--circi-control-field': '32px',
  '--circi-control-large': '44px',
  /**
   * Every corner drawn with a radius token is square. Still round by their own values, for the
   * work on each area: Avatar, AvatarStack, BottomBar's badge, CompareHandle, SettingsRow's dot,
   * Sheet's handle, Slider, Switch and the scrollbars. Status glyphs and spinners stay round.
   */
  '--circi-radius-inline': '0',
  '--circi-radius-control': '0',
  '--circi-radius-popup': '0',
  '--circi-radius-panel': '0',
  '--circi-radius-command': '0',
  /** `fast` for color, `move` for drawers. Nothing moves with reduced motion. */
  '--circi-motion-fast': '120ms',
  '--circi-motion-move': '150ms',
  '--circi-motion-ease': 'cubic-bezier(0.2, 0.7, 0.2, 1)',
} as const
