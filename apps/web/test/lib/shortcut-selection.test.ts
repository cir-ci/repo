import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

const SRC = join(import.meta.dirname, '../../src')

/** The text between the bracket at `from` and the one that closes it. */
function bracketed(source: string, from: number): string {
  let depth = 0
  for (let at = from; at < source.length; at++) {
    if ('({['.includes(source.charAt(at))) depth++
    else if (')}]'.includes(source.charAt(at)) && --depth === 0) return source.slice(from, at)
  }
  return source.slice(from)
}

/** The code without what its strings say; the expressions inside a template stay. */
const withoutText = (code: string) =>
  code
    .replaceAll(/`[^`]*`/g, (text) => (text.match(/\$\{[^}]*\}/g) ?? []).join(' '))
    .replaceAll(/'[^'\n]*'/g, "''")

/**
 * The selected item read inside a `useShortcutHandlers({ … })`: `selected`, or the name a page
 * gives it when it takes it from a selection hook (`selected: cursor`).
 */
function selectionReads(source: string): string[] {
  const code = source.replaceAll(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g, '')
  const names = [...code.matchAll(/\bselected: (\w+),[^}]*\} = use\w+\(/g)].map((m) => m[1])
  const reads = new RegExp(`\\b(?:${['selected', ...names].join('|')})\\b`, 'g')
  return [...code.matchAll(/\buseShortcutHandlers\(/g)].flatMap(
    (call) => withoutText(bracketed(code, call.index + call[0].length - 1)).match(reads) ?? [],
  )
}

describe('shortcut handlers', () => {
  it('get the item from `act`, never from `selected`, which may be a neighbor nobody chose', () => {
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) =>
      /\.tsx?$/.test(f),
    )
    const sources = files.map((file) => ({ file, source: readFileSync(join(SRC, file), 'utf8') }))
    expect(sources.filter((s) => s.source.includes('useShortcutHandlers(')).length).toBeGreaterThan(
      4,
    )
    expect(sources.filter((s) => selectionReads(s.source).length > 0).map((s) => s.file)).toEqual(
      [],
    )
  })

  it('are caught when they do', () => {
    expect(
      selectionReads('useShortcutHandlers({ dismiss: () => { if (selected) drop(selected) } })'),
    ).toEqual(['selected', 'selected'])
    expect(selectionReads('useShortcutHandlers({ open: () => open(list.selected) })')).toEqual([
      'selected',
    ])
    expect(
      selectionReads(
        'const { selected: cursor, act } = useSelectableList({ items })\nuseShortcutHandlers({ select: () => tick(cursor) })',
      ),
    ).toEqual(['cursor'])
    expect(
      selectionReads('const a = selected\nuseShortcutHandlers({ dismiss: () => act(drop) })'),
    ).toEqual([])
  })
})
