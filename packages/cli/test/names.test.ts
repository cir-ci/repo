import { describe, expect, it } from 'vitest'

import { captureName, capturePath, claimCapture, DEFAULT_DIR, toolDir } from '#src/names.ts'

describe('captureName', () => {
  it("applies Vitest's own rule, so a name means the same file in both", () => {
    expect(captureName('hero')).toBe('hero')
    expect(captureName('Settings Page')).toBe('Settings-Page')
    expect(captureName('button/variants/light')).toBe('button/variants/light')
    expect(captureName('hero.png')).toBe('hero')
  })

  it('names an unnamed call from its test name and its number, the same on every run', () => {
    expect(captureName('card > renders 2')).toBe('card-renders-2')
    expect(captureName('card > renders 2')).toBe(captureName('card > renders 2'))
  })

  it('keeps the letters of other scripts, so their names differ', () => {
    expect(captureName('דף הבית 1')).toBe('דף-הבית-1')
    expect(captureName('ホーム > 表示 1')).toBe('ホーム-表示-1')
    expect(captureName('Кнопка/Primary!')).toBe('Кнопка/Primary')
    // Written with a combining mark or without, it is one name.
    expect(captureName('ガ')).toBe(captureName('\u30ab\u3099'))
  })

  it('never changes the file of a Latin name, whose baselines would be lost', () => {
    // What each of these has been called since the first release.
    const names: Record<string, string> = {
      café: 'caf',
      'Größe: 10µm': 'Gre-10m',
      'price: $5': 'price-5',
      'été/Über uns': 't/ber-uns',
      '✅ done': '-done',
      'm² (1)': 'm-1',
      '!! !!': '-',
    }
    for (const [name, file] of Object.entries(names)) expect(captureName(name)).toBe(file)
  })

  it('names what had no usable name before when it has letters', () => {
    expect(captureName('é')).toBe('é')
    expect(() => captureName('!!')).toThrow(/usable/)
    expect(() => captureName('✅')).toThrow(/usable/)
  })

  it('fits a long title in a file name, and still tells two apart', () => {
    const long = 'あ'.repeat(100)
    const one = captureName(`${long}い`)
    expect(new TextEncoder().encode(`${one}.png.json`).length).toBeLessThan(255)
    expect(one).not.toBe(captureName(`${long}う`))
  })

  it('never leaves its folder', () => {
    expect(captureName('../../etc/passwd')).toBe('etc/passwd')
    expect(captureName('/abs/olute')).toBe('abs/olute')
    expect(() => captureName('///')).toThrow(/usable/)
  })
})

describe('claimCapture', () => {
  it('refuses a second name for a file, and takes the same one again', () => {
    const taken = new Map<string, string>()
    claimCapture(taken, 'a/price-5.png', 'price: 5')
    // A retried test takes its screenshot again.
    expect(() => claimCapture(taken, 'a/price-5.png', 'price: 5')).not.toThrow()
    expect(() => claimCapture(taken, 'b/price-5.png', 'price: $5')).not.toThrow()
    expect(() => claimCapture(taken, 'a/price-5.png', 'price: $5')).toThrow(
      'The screenshots "price: 5" and "price: $5" would both be saved as price-5.png',
    )
  })
})

describe('claimCapture where the file system ignores case', () => {
  it('refuses names that differ only in it, and nowhere else', () => {
    const taken = new Map<string, string>()
    claimCapture(taken, 'a/Button.png', 'Button', true)
    expect(() => claimCapture(taken, 'a/button.png', 'button', true)).toThrow(
      /"Button" and "button"/,
    )
    claimCapture(taken, 'b/Button.png', 'Button')
    expect(() => claimCapture(taken, 'b/button.png', 'button')).not.toThrow()
  })
})

describe('capturePath', () => {
  it('puts a capture under the test file, so equal names in two files never share a file', () => {
    expect(capturePath('.circi/screenshots', 'src/card.test.tsx', 'hero')).toBe(
      '.circi/screenshots/src/card.test.tsx/hero.png',
    )
    expect(capturePath('.circi/shots/', 'a/b.test.ts', 'x/y')).toBe(
      '.circi/shots/a/b.test.ts/x/y.png',
    )
  })

  it('keeps a test file path inside the folder', () => {
    expect(capturePath('d', '../outside.test.ts', 'a')).toBe('d/outside.test.ts/a.png')
  })
})

describe('toolDir', () => {
  it("is the tool's own folder inside the captures' folder, whatever the tool", () => {
    expect(toolDir(DEFAULT_DIR, 'vitest')).toBe('.circi/screenshots/vitest')
    expect(toolDir('shots/', 'storybook')).toBe('shots/storybook')
    expect(toolDir('/abs/dir', 'cypress')).toBe('/abs/dir/cypress')
  })

  it("keeps names free of the tool's folder: a capture's name is its path inside it", () => {
    expect(capturePath(toolDir(DEFAULT_DIR, 'vitest'), 'a.test.ts', 'x')).toBe(
      '.circi/screenshots/vitest/a.test.ts/x.png',
    )
  })
})
