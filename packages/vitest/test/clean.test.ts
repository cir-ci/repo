import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { cleanVitestCaptures, recordCaptures } from '#src/clean.ts'

let root = ''
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'circi-clean-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

async function files(...paths: string[]) {
  for (const path of paths) {
    // oxlint-disable-next-line no-await-in-loop -- a few small files
    await mkdir(dirname(join(root, path)), { recursive: true })
    // oxlint-disable-next-line no-await-in-loop -- a few small files
    await writeFile(join(root, path), 'x')
  }
}

const there = (...paths: string[]) => paths.filter((path) => existsSync(join(root, path)))

/** What someone may keep in a folder they gave as `dir`. */
const THEIRS = [
  'mytests/vitest/helper.ts',
  'mytests/vitest/logo.png',
  'mytests/vitest/__screenshots__/a.test.ts/hero-chromium-darwin.png',
  'mytests/vitest/data/x.png',
  'mytests/vitest/data/x.png.json',
]

describe('cleanVitestCaptures', () => {
  it("removes captures from a folder of the user's, and nothing else", async () => {
    await files('src/a.test.ts', 'mytests/vitest/src/a.test.ts/deep/hero.png', ...THEIRS)
    const left = cleanVitestCaptures(join(root, 'mytests/vitest'), root)
    expect(there(...THEIRS)).toEqual(THEIRS)
    // The folders that only held captures go with them.
    expect(there('mytests/vitest/src')).toEqual([])
    expect(left).toHaveLength(3)
  })

  it('knows the captures of a test file that is gone from the record of the last run', async () => {
    const capture = 'mytests/vitest/gone.test.ts/hero.png'
    await files(capture)
    const dir = join(root, 'mytests/vitest')
    cleanVitestCaptures(dir, root)
    expect(there(capture)).toEqual([capture])
    recordCaptures(dir, ['gone.test.ts/hero.png'])
    cleanVitestCaptures(dir, root)
    expect(there(capture)).toEqual([])
  })

  it('needs no record in the default folder, and still leaves what is not a capture', async () => {
    const own = '.circi/screenshots/vitest/gone.test.ts/hero.png'
    const other = '.circi/screenshots/vitest/notes.txt'
    await files(own, other)
    cleanVitestCaptures(join(root, '.circi/screenshots/vitest'), root)
    expect(there(own, other)).toEqual([other])
  })

  it('treats a link as the folder it leads to, and follows none inside', async () => {
    await files(
      'src/a.test.ts',
      'real/src/a.test.ts/hero.png',
      'real/gone.test.ts/x.png',
      'far/y.png',
    )
    await mkdir(join(root, '.circi/screenshots'), { recursive: true })
    await symlink(join(root, 'real'), join(root, '.circi/screenshots/vitest'))
    await symlink(join(root, 'far'), join(root, 'real/a.test.ts'))
    cleanVitestCaptures(join(root, '.circi/screenshots/vitest'), root)
    expect(there('real/src/a.test.ts/hero.png', 'real/gone.test.ts/x.png', 'far/y.png')).toEqual([
      'real/gone.test.ts/x.png',
      'far/y.png',
    ])
    expect(there('.circi/screenshots/vitest')).toHaveLength(1)
  })
})
