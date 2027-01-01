import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

interface Result {
  compared: number
  changed: string[]
  gone: string[]
  added: string[]
}
interface Script {
  parse: (args: string[]) => { names: string[]; asked?: string }
  compare: (a: string, b: string, same: Script['samePixels']) => Promise<Result>
  samePixels: (a: Buffer, b: Buffer) => Promise<boolean>
}
const path = pathToFileURL(resolve(import.meta.dirname, '../../../scripts/visual-check.mjs')).href
const script: Script = await import(path)

const png = (color: string, compressionLevel = 6) =>
  sharp({ create: { width: 4, height: 4, channels: 3, background: color } })
    .png({ compressionLevel })
    .toBuffer()

let dir: string
const put = (file: string, data: Buffer) => {
  mkdirSync(join(dir, file, '..'), { recursive: true })
  writeFileSync(join(dir, file), data)
}
const run = () => script.compare(join(dir, 'before'), join(dir, 'after'), script.samePixels)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'visual-check-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('scripts/visual-check.mjs', () => {
  it('reads what to check, and refuses to check nothing', () => {
    expect(script.parse(['web'])).toEqual({ names: ['web'], asked: undefined })
    expect(script.parse(['web', 'ui', '--base', 'v1'])).toEqual({
      names: ['web', 'ui'],
      asked: 'v1',
    })
    expect(() => script.parse([])).toThrow('Name what to check')
    expect(() => script.parse(['pages'])).toThrow('Name what to check')
  })

  it('tells a changed picture, one that is gone and a new one apart', async () => {
    put('before/inbox/light.png', await png('#fff'))
    put('after/inbox/light.png', await png('#fffffe'))
    put('before/old.png', await png('#fff'))
    put('after/new.png', await png('#fff'))
    expect(await run()).toEqual({
      compared: 2,
      changed: ['inbox/light.png'],
      gone: ['old.png'],
      added: ['new.png'],
    })
  })

  it('takes the same pixels in another file as no change', async () => {
    const [a, b] = [await png('#abc', 0), await png('#abc', 9)]
    expect(a.equals(b)).toBe(false)
    put('before/a.png', a)
    put('after/a.png', b)
    expect(await run()).toMatchObject({ compared: 1, changed: [], gone: [], added: [] })
  })
})
