import { createContext, type ReactNode, use, useInsertionEffect, useState } from 'react'

import { type ColorSchemeState, useColorSchemeManager } from './color-scheme.ts'
import { activeDesign, type Design, DESIGN_ATTRIBUTE } from './next-design.ts'

const ColorSchemeContext = createContext<ColorSchemeState | undefined>(undefined)
const DesignContext = createContext<Design | undefined>(undefined)

/** The design in force (next-design.ts), for what a stylesheet can't switch. */
export const useDesign = (): Design => use(DesignContext) ?? 'current'

/**
 * The viewer's colour scheme: `mode` (their choice), `resolvedScheme` (what is in force) and
 * `setMode`. Must be used inside `CirciTheme`.
 */
export function useColorScheme(): ColorSchemeState {
  const state = use(ColorSchemeContext)
  if (!state) throw new Error('useColorScheme must be used inside CirciTheme')
  return state
}

const mark = (design: Design) => {
  if (design === 'next') document.documentElement.setAttribute(DESIGN_ATTRIBUTE, design)
  else document.documentElement.removeAttribute(DESIGN_ATTRIBUTE)
}

/** The themes that name the page's design, the newest last, and what `<html>` named before them. */
const marking: { design: Design }[] = []
let unmarked: Design = 'current'

/** Names `design` on `<html>` until the returned function is called, whatever the order of the calls. */
function markPage(design: Design): () => void {
  if (marking.length === 0) unmarked = activeDesign()
  const own = { design }
  marking.push(own)
  mark(design)
  return () => {
    marking.splice(marking.indexOf(own), 1)
    mark(marking.at(-1)?.design ?? unmarked)
  }
}

/**
 * Wrap the whole app (or a preview) in this: it owns the colour scheme and marks `<html>` with it
 * (`data-circi-color-scheme`), which picks the token variables and `color-scheme` defined in
 * `global.css`.
 *
 * The scheme follows the system and remembers the viewer's choice (`ColorSchemeControl`). Pass
 * `mode` to pin it (previews, tests): a pinned scheme is never stored.
 *
 * The design (`next-design.ts`) is the one of the theme around this one, else the one `<html>`
 * already names, unless `design` pins it. A page has one design: don't pin two side by side.
 */
export function CirciTheme(props: CirciTheme.Props) {
  const state = useColorSchemeManager(props.mode)
  const outer = use(DesignContext)
  const [onPage] = useState(activeDesign)
  const { design = outer ?? onPage } = props
  // A theme that only follows the one around it leaves the page to it.
  const marks = outer === undefined || props.design !== undefined
  // Before any layout effect, so a component that measures itself does it in this design.
  useInsertionEffect(() => (marks ? markPage(design) : undefined), [design, marks])
  return (
    <ColorSchemeContext value={state}>
      <DesignContext value={design}>{props.children}</DesignContext>
    </ColorSchemeContext>
  )
}

export namespace CirciTheme {
  export interface Props {
    children: ReactNode
    /** Pin the colour scheme instead of following the system and the viewer's choice. */
    mode?: 'light' | 'dark'
    /** Pin the design instead of taking the one `<html>` names (previews, tests). */
    design?: Design
  }
}
