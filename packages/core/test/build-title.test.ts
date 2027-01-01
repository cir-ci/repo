import { describe, expect, it } from 'vitest'

import { buildTitle, MAX_BUILD_TITLE } from '#src/index.ts'

describe('buildTitle', () => {
  it('is the first line with something on it', () => {
    expect(buildTitle('Redesign home\n\nLonger text')).toBe('Redesign home')
    expect(buildTitle('\r\n  \r\n Fix   the\tmenu \r\nmore')).toBe('Fix the menu')
  })

  it('is null for nothing', () => {
    for (const nothing of [null, undefined, '', ' \n\t\n', '\u0000\u202e']) {
      expect(buildTitle(nothing)).toBeNull()
    }
  })

  it('drops control characters and marks that reorder text', () => {
    expect(buildTitle('a\u0000b \u202egnp.exe\u202c\u2066x\u2069')).toBe('a b gnp.exex')
  })

  it('leaves markup, emoji and other scripts as they are', () => {
    for (const text of ['<img src=x onerror=alert(1)> & **bold**', '👩‍💻 שלום 你好']) {
      expect(buildTitle(text)).toBe(text)
    }
  })

  it('cuts long titles between characters, never inside one', () => {
    const cut = buildTitle('👍'.repeat(500)) ?? ''
    expect(Array.from(cut)).toHaveLength(MAX_BUILD_TITLE)
    expect(cut).toBe(`${'👍'.repeat(MAX_BUILD_TITLE - 1)}…`)
    expect(buildTitle('x'.repeat(MAX_BUILD_TITLE))).toBe('x'.repeat(MAX_BUILD_TITLE))
    expect(buildTitle('\ud83d')).toBe('\ufffd')
  })
})

describe('invisible characters', () => {
  it('are removed when they reorder or hide text', () => {
    const marks = ['\u061c', '\u00ad', '\u180e', '\ufff9', '\ufffb', '\u{e0001}', '\u{e0041}']
    for (const mark of marks) expect(buildTitle(`Ho${mark}me`)).toBe('Home')
  })

  it('alone are no title', () => {
    for (const text of [
      '\u200d',
      '\u200c \u200d',
      '\u{e0041}\u{e007f}',
      '\ufe0f',
      '\u3164',
      '\u2800',
    ]) {
      expect(buildTitle(text)).toBeNull()
    }
    expect(buildTitle('\u200d\nFix it')).toBe('Fix it')
    expect(buildTitle('👩\u200d💻 Home')).toBe('👩\u200d💻 Home')
  })
})
