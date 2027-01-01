import { describe, expect, it } from 'vitest'

import { type BrowserProject, browserSuffix } from '#src/registry.ts'

function project(browser: string, files: string[], name = browser): BrowserProject {
  return { files: () => Promise.resolve(files), browser, name }
}

function suffixes(...browsers: BrowserProject[]): Promise<string[]> {
  return Promise.all(browsers.map((_, index) => browserSuffix(browsers, index)))
}

describe('browserSuffix', () => {
  it('leaves the first browser its names, and marks the others by browser', async () => {
    const files = ['/app/a.test.ts']
    expect(
      await suffixes(
        project('chromium', files),
        project('firefox', files),
        project('webkit', files),
      ),
    ).toEqual(['', '@firefox', '@webkit'])
  })

  it('marks the same browser again by the name of its project', async () => {
    const files = ['/app/a.test.ts']
    const phone = project('chromium', files, 'ui (phone)')
    expect(await suffixes(project('chromium', files), phone)).toEqual(['', '@ui-phone'])
  })

  it('marks one that shares only some of the files', async () => {
    const all = project('chromium', ['/app/a.test.ts', '/app/b.test.ts'])
    expect(await suffixes(all, project('firefox', ['/app/b.test.ts']))).toEqual(['', '@firefox'])
  })

  it('changes no name where the test files differ', async () => {
    const lib = project('chromium', ['/lib/a.test.ts'], 'lib')
    expect(await suffixes(project('chromium', ['/app/a.test.ts']), lib)).toEqual(['', ''])
  })
})
