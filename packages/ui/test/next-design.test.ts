import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { nextExtras, nextPalettes, nextScale } from '#src/next-design.ts'
import { palettes, tokenVariables } from '#src/theme.ts'

import { tokensCss } from '../tokens-css.ts'

const SRC = join(import.meta.dirname, '../src')

function luminance(hex: string) {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [la, lb] = [luminance(a), luminance(b)]
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/** The pairs of `inks` and `grounds` under `least`, so a failure names every one. */
const under = (least: number, inks: Record<string, string>, grounds: Record<string, string>) =>
  Object.entries(inks).flatMap(([ink, a]) =>
    Object.entries(grounds).flatMap(([ground, b]) =>
      contrast(a, b) < least ? [`${ink} on ${ground}: ${contrast(a, b).toFixed(2)}`] : [],
    ),
  )

describe.each(['light', 'dark'] as const)('the next design in %s', (scheme) => {
  const p = nextPalettes[scheme]
  const extra = nextExtras[scheme]
  /** Everything words and glyphs are drawn on. */
  const grounds = {
    ...p.surface,
    hover: p.action.hover,
    selected: p.action.selected,
    quiet: extra['--circi-fill-quiet'],
    code: extra['--circi-code'],
    chromeHover: extra['--circi-chrome-hover'],
    chromeSelected: extra['--circi-chrome-selected'],
  }

  it('text reads at 4.5:1 on every ground', () => {
    expect(under(4.5, { ...p.text, ink: p.accent.text }, grounds)).toEqual([])
  })

  // Not on the chrome's selected row: words there are in the text color (nextExtras).
  it('state words read at 4.5:1 on the pane, the chrome, a popup and a hovered or selected row', () => {
    const { failedFill: _bar, ...states } = p.state
    const words = { ...states, unchanged: p.text.tertiary }
    const { panel, overlay } = p.surface
    const { hover, selected } = p.action
    expect(under(4.5, words, { ...p.surface, panel, overlay, hover, selected })).toEqual([])
  })

  it('state glyphs, the difference and comment pins stand out at 3:1 on every ground', () => {
    const { failedFill: _bar, ...glyphs } = p.state
    const marks = { ...glyphs, diff: extra['--circi-diff'], note: p.other.annotation }
    expect(under(3, marks, grounds)).toEqual([])
  })

  it("a control's outline stands out at 3:1 where controls sit", () => {
    const { chrome, panel, overlay } = p.surface
    expect(under(3, { outline: p.line.strong }, { chrome, panel, overlay })).toEqual([])
  })

  it('words on a fill read at 4.5:1: a primary button, a toast, a delete button, a pin', () => {
    expect(contrast(p.accent.onAccent, p.accent.main)).toBeGreaterThanOrEqual(4.5)
    const onFailed = scheme === 'light' ? '#ffffff' : p.surface.chrome
    expect(contrast(onFailed, p.state.failed)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(p.other.annotationText, p.other.annotation)).toBeGreaterThanOrEqual(4.5)
  })
})

describe("the next design's switch", () => {
  const css = tokensCss()
  const on = ":root[data-circi-design='next']"

  it("keeps every one of today's blocks as they were, and writes its own only under the attribute", () => {
    const [today = '', ...next] = css.split(on)
    for (const scheme of ['light', 'dark'] as const)
      for (const [name, value] of Object.entries(tokenVariables(scheme)))
        expect(today).toContain(`${name}: ${value};`)
    for (const name of [
      ...Object.keys(nextExtras.light),
      '--circi-font-display',
      '--circi-space-1',
    ])
      expect(today).not.toContain(`${name}:`)
    expect(next.length).toBeGreaterThan(0)
  })

  it('has square corners for every radius token there is', () => {
    const radii = [...css.matchAll(/(--circi-radius-[a-z]+):/g)].map((m) => m[1])
    for (const name of new Set(radii)) expect(nextScale).toHaveProperty([name ?? ''], '0')
  })

  it('has both schemes define the same tokens', () => {
    expect(Object.keys(nextExtras.light)).toEqual(Object.keys(nextExtras.dark))
    for (const scheme of ['light', 'dark'] as const)
      expect(Object.keys(tokenVariables(scheme, nextPalettes))).toEqual(
        Object.keys(tokenVariables(scheme, palettes)),
      )
  })

  it('uses its own tokens only inside its blocks, which are the last thing in a stylesheet', () => {
    const own = [...Object.keys(nextExtras.light), ...Object.keys(nextScale)].filter(
      (name) => !/radius|font-sans/.test(name),
    )
    const switched = ":where(:root[data-circi-design='next']) {"
    const files = readdirSync(SRC).filter((name) => name.endsWith('.module.css'))
    const sources = files.map((file) => readFileSync(join(SRC, file), 'utf8').split(switched))
    expect(sources.filter((parts) => parts.length === 2).length).toBeGreaterThan(10)
    for (const [i, [today = '', next = '\n}\n']] of sources.entries()) {
      for (const name of own) expect(today, `${files[i]}`).not.toContain(`var(${name})`)
      // Nothing after the block's closing brace.
      expect(next.indexOf('\n}\n'), `${files[i]}`).toBe(next.length - 3)
    }
  })
})
