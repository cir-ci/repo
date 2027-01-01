import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import {
  COLOR_SCHEME_ATTRIBUTE,
  DESIGN_ATTRIBUTE,
  DESIGN_STORAGE_KEY,
  MODE_STORAGE_KEY,
  nextPalettes,
} from '@circi/ui'
import { describe, expect, it } from 'vitest'

describe('index.html', () => {
  it("picks the scheme with the theme's storage key and attribute, so the first paint matches", async () => {
    const html = await readFile(resolve(import.meta.dirname, '../index.html'), 'utf8')
    expect(html).toContain(`'${MODE_STORAGE_KEY}'`)
    expect(html).toContain(`'${COLOR_SCHEME_ATTRIBUTE}'`)
  })

  it('turns the next design on only when this browser asked for it', async () => {
    const html = await readFile(resolve(import.meta.dirname, '../index.html'), 'utf8')
    expect(html).toContain(`if (localStorage.getItem('${DESIGN_STORAGE_KEY}') === 'next')`)
    expect(html.split(DESIGN_ATTRIBUTE)).toHaveLength(2)
    const chrome = (['dark', 'light'] as const).map((s) => nextPalettes[s].surface.chrome)
    expect(html).toContain(`meta.media.includes('dark') ? '${chrome[0]}' : '${chrome[1]}'`)
  })
})
