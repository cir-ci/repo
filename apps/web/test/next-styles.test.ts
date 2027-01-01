import { describe, expect, it } from 'vitest'

import { onlyNext, splitNext, statements } from '../scripts/next-styles.ts'

const NEXT = ':where(:root[data-circi-design=next])'

describe('the next design in the first stylesheets', () => {
  it('reads statements past strings, escapes and nested blocks', () => {
    const list = [
      '@charset "utf-8;";',
      '.a:before{content:"}"}',
      String.raw`.b\{c{top:0}`,
      '@media (width<=760px){.a{top:0}.b{top:1px}}',
    ]
    expect(statements(list.join(''))).toEqual(list)
  })

  it('takes a rule only when nothing in it applies with the switch off', () => {
    expect(onlyNext(`${NEXT} .a,${NEXT} .b:is(.c,.d){top:0}`)).toBe(true)
    expect(onlyNext(`@media print{${NEXT} .a{top:0}}`)).toBe(true)
    expect(onlyNext(`@font-face{font-family:Libre Franklin Fallback;src:local(Arial)}`)).toBe(true)
    expect(onlyNext(`.a,${NEXT} .b{top:0}`)).toBe(false)
    expect(onlyNext(`@media print{.a{top:0}${NEXT} .a{top:0}}`)).toBe(false)
    expect(onlyNext('@keyframes a{to{top:0}}')).toBe(false)
    expect(onlyNext('.a:not([data-circi-design=next]){top:0}')).toBe(false)
  })

  it('keeps every rule in its order for the switch, and only the font declarations once', () => {
    const font = '@font-face{font-family:Inter;src:url(/i.woff2)}'
    const { today, next } = splitNext([`.a{top:0}${NEXT} .a{top:1px}`, `${font}.b{top:2px}`])
    expect(today).toEqual(['.a{top:0}', `${font}.b{top:2px}`])
    expect(next).toBe(`.a{top:0}${NEXT} .a{top:1px}.b{top:2px}`)
  })
})
