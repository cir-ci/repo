import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

import { COLOR_SCHEME_ATTRIBUTE, tokenVariables } from '@circi/ui/theme'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// Builds the dashboard (the production build the server and the Docker image serve) and checks the
// styles are in it. A side-effect-only `import './global.css'` inside @circi/ui was once dropped by
// the bundler, so the build had every component's CSS but no `--circi-*` definitions: an unstyled
// page in Times, which no type check or unit test sees.
const root = join(import.meta.dirname, '..')
const cache = join(root, 'node_modules/.cache')
let out: string
let css: string
let html: string

beforeAll(() => {
  mkdirSync(cache, { recursive: true })
  out = mkdtempSync(join(cache, 'build-styles-'))
  execFileSync('pnpm', ['exec', 'vite', 'build', '--outDir', out, '--logLevel', 'error'], {
    cwd: root,
    stdio: 'pipe',
    // Vitest sets NODE_ENV=test, which would bundle React's development build.
    env: { ...process.env, NODE_ENV: 'production' },
  })
  const assets = join(out, 'assets')
  css = readdirSync(assets)
    .filter((f) => f.endsWith('.css'))
    .map((f) => readFileSync(join(assets, f), 'utf8'))
    .join('\n')
  html = readFileSync(join(out, 'index.html'), 'utf8')
}, 120_000)

/** The script and stylesheet files index.html loads with the switch off, as their contents. */
function initial(): Buffer[] {
  const always = html.replace(/<script>if\([^<]*document\.write\(.*?<\/script>/, '')
  return [
    ...new Set(
      [...always.matchAll(/(?:src|href)="\/assets\/([^"]+\.(?:js|css))"/g)].map((m) => m[1]!),
    ),
  ].map((f) => readFileSync(join(out, 'assets', f)))
}

afterAll(() => rmSync(out, { recursive: true, force: true }))

describe('the built dashboard', () => {
  it("keeps the next design's fonts out of what every page loads, and ships their licenses", () => {
    expect(readdirSync(join(out, 'assets')).some((f) => f.startsWith('anybody-latin'))).toBe(true)
    for (const file of initial())
      expect(file.toString()).not.toMatch(/Franklin Variable['"]?;[^}]*src/)
    expect(html).not.toMatch(/franklin|anybody/i)
    expect(readFileSync(join(out, 'sw.js'), 'utf8')).not.toMatch(
      /next-fonts|next-styles|libre-franklin|anybody/,
    )
    for (const font of ['anybody', 'inter', 'jetbrains-mono', 'libre-franklin'])
      expect(readFileSync(join(out, `licenses/${font}.txt`), 'utf8')).toContain(
        'SIL Open Font License',
      )
  })

  it('defines every token for both colour schemes', () => {
    const attr = COLOR_SCHEME_ATTRIBUTE
    expect(css).toMatch(/:root\{[^}]*--circi-surface-chrome:/)
    expect(css).toMatch(new RegExp(`\\[${attr}=(?:"|)dark(?:"|)\\]\\{[^}]*--circi-surface-chrome:`))
    expect(css).toMatch(
      new RegExp(`\\[${attr}=(?:"|)light(?:"|)\\]\\{[^}]*--circi-surface-chrome:`),
    )
    // The light value is in there verbatim, not only a variable name.
    expect(css).toContain(
      `--circi-surface-chrome:${tokenVariables('light')['--circi-surface-chrome']}`,
    )
  })

  it('defines the font stacks and the base reset', () => {
    expect(css).toMatch(/--circi-font-sans:/)
    expect(css).toMatch(/--circi-font-mono:/)
    expect(css).toMatch(/:where\(body\)\{[^}]*background:var\(--circi-surface-chrome\)/)
  })

  it('draws the loading screen before any script runs: the logo above an empty #root, styled by a linked stylesheet', () => {
    expect(html).toMatch(
      /<div id="circi-boot" class="circi-boot"[^>]*>\s*<img src="\/assets\/[^"]+\.svg" alt="CirCI"[^>]*>\s*<\/div>\s*<div id="root"><\/div>/,
    )
    const linked = [
      ...html.matchAll(/<link rel="stylesheet"[^>]*href="\/assets\/([^"]+\.css)"/g),
    ].map((m) => readFileSync(join(out, 'assets', m[1]!), 'utf8'))
    expect(linked.some((c) => c.includes('.circi-boot{'))).toBe(true)
  })

  it('links the stylesheet that carries them from index.html', () => {
    const linked = [
      ...html.matchAll(/<link rel="stylesheet"[^>]*href="\/assets\/([^"]+\.css)"/g),
    ].map((m) => readFileSync(join(out, 'assets', m[1]!), 'utf8'))
    expect(linked.some((c) => c.includes('--circi-surface-chrome:'))).toBe(true)
  })

  // A first page load on a server without HTTP/2 fetches about six files at a time, so the number
  // of files matters as much as their size. Before the chunk groups (vite.config.ts) it was 143
  // files, 1,086 kB, 371 kB gzip, 90 of them one Lucide icon each; then 54, 1,023 kB, 331 kB. With
  // everything it needs in fixed groups it is 10, whatever lazy code shares with it.
  describe('the files index.html loads', () => {
    it('stays under a file budget', () => {
      expect(initial().length).toBeLessThanOrEqual(12)
    })

    it('is no bigger than it was before the next design', () => {
      const files = initial()
      expect(files.reduce((n, b) => n + b.length, 0)).toBeLessThanOrEqual(1024 * 1024)
      expect(files.reduce((n, b) => n + gzipSync(b).length, 0)).toBeLessThanOrEqual(331 * 1024)
    })

    it("has nothing of the next design's shell, drawers or icons, which load in chunks of their own", () => {
      for (const name of ['NextFrame', 'next-icons'])
        expect(readdirSync(join(out, 'assets')).some((f) => f.startsWith(`${name}-`))).toBe(true)
      expect(html).not.toMatch(/NextFrame|next-icons/)
      for (const file of initial())
        // A class of the rail, the drawer's own words, an icon of the rail.
        expect(file.toString()).not.toMatch(/Resize the drawer|ReviewsAreaIcon|Nothing to review/)
    })

    it("has none of the next design's styles: only the switch loads them, before the first paint", () => {
      for (const file of initial())
        expect(file.toString()).not.toMatch(/\[data-circi-design=|Libre Franklin Fallback/)
      const [, file = ''] = /document\.write\('<link[^>]*href="\/assets\/([^"]+)"/.exec(html) ?? []
      // After the stylesheets it goes with: of two rules of the same weight the later wins.
      expect(
        html.lastIndexOf('<link rel="stylesheet" crossorigin href="/assets/first-'),
      ).toBeLessThan(html.indexOf('document.write'))
      const next = readFileSync(join(out, 'assets', file), 'utf8')
      expect(next).toContain('[data-circi-design=next]{--circi-')
      expect(next).toMatch(/\[data-circi-design=next\]\) \._root/)
      // The loading screen's logo is the mark the app then draws.
      expect(next).toMatch(/\.circi-boot img\{[^}]*content:url\("?\/assets\/mark-/)
    })

    it('shares the static Lucide icons in one file', () => {
      const chunks = readdirSync(join(out, 'assets')).filter((f) => /^icons-.*\.js$/.test(f))
      expect(chunks).toHaveLength(1)
      expect(html).toContain(`/assets/${chunks[0]}`)
    })

    it('keeps the project icon loaders in a lazy chunk of a sensible size', () => {
      const glyph = readdirSync(join(out, 'assets')).filter((f) => /^ProjectGlyph-.*\.js$/.test(f))
      expect(glyph).toHaveLength(1)
      expect(html).not.toContain(glyph[0]!)
      // 267 kB (60 kB gzip) while its preload table listed every icon's dependencies.
      expect(readFileSync(join(out, 'assets', glyph[0]!)).length).toBeLessThan(170 * 1024)
    })
  })

  describe('the font preload and the service worker manifest', () => {
    it("preloads Inter's Latin font by its hashed name, with crossorigin, and no other font", () => {
      const links = [...html.matchAll(/<link rel="preload"[^>]*>/g)].map((m) => m[0])
      const fonts = links.filter((l) => l.includes('as="font"'))
      expect(fonts).toHaveLength(1)
      const [font] = fonts
      expect(font).toMatch(/href="\/assets\/inter-latin-wght-normal-[^"]+\.woff2"/)
      expect(font).toContain('crossorigin')
      expect(font).toContain('type="font/woff2"')
      const file = /href="\/(assets\/[^"]+)"/.exec(font!)![1]!
      expect(readdirSync(join(out, 'assets'))).toContain(file.replace('assets/', ''))
    })

    it("writes this build's files into sw.js, without the icon picker's icons or the other alphabets' fonts", () => {
      const worker = readFileSync(join(out, 'sw.js'), 'utf8')
      const built = readdirSync(join(out, 'assets'))
      const entry = built.find((f) => /^index-.*\.js$/.test(f))!
      expect(worker).toContain(`/assets/${entry}`)
      const iconFiles = built.filter((f) => /^[a-z][a-z0-9-]+-[A-Za-z0-9_-]{8}\.js$/.test(f))
      // About 1,700 icon files exist; the manifest names none of the picker's.
      expect(iconFiles.length).toBeGreaterThan(1000)
      const named = iconFiles.filter((f) => worker.includes(`/assets/${f}`))
      expect(named.length).toBeLessThan(120)
      expect(worker).toMatch(/inter-latin-wght-normal-[^,`]+\.woff2/)
      expect(worker).not.toMatch(/inter-cyrillic/)
    })
  })
})
