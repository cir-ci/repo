import type { Plugin } from 'vite'

/** A line of text, at this height. */
const line = (y: number) =>
  `<rect x="24" y="${y}" width="${200 + ((y * 7) % 150)}" height="8" fill="#bbb"/>`

/**
 * A stand-in for a screenshot: a small page drawn from its name alone, so the same name is always
 * the same picture. `head…` and `base…` of one name differ in one block, as a changed screenshot
 * does, and `diff…` marks that block.
 */
function picture(name: string): string {
  const side = name.slice(0, 4)
  let hue = 7
  for (let i = 4; i < name.length; i++) hue = (hue * 31 + name.charCodeAt(i)) % 360
  const block =
    side === 'base'
      ? '<rect x="24" y="200" width="120" height="32" fill="#555"/>'
      : `<rect x="24" y="212" width="160" height="32" fill="hsl(${hue} 60% 40%)"/>`
  const mark = side === 'diff' ? '<rect x="24" y="200" width="160" height="44" fill="#f0f"/>' : ''
  // A full page: the same text again and again.
  if (name.endsWith('long')) {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="3875" viewBox="0 0 400 3875">
<rect width="400" height="3875" fill="#fff"/><rect width="400" height="40" fill="hsl(${hue} 45% 55%)"/>
${Array.from({ length: 180 }, (_, i) => line(64 + i * 20)).join('')}${block}${mark}</svg>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
<rect width="400" height="300" fill="#fff"/><rect width="400" height="40" fill="hsl(${hue} 45% 55%)"/>
<rect x="24" y="64" width="220" height="16" fill="#333"/><rect x="24" y="96" width="352" height="8" fill="#bbb"/>
<rect x="24" y="116" width="300" height="8" fill="#bbb"/><rect x="24" y="136" width="330" height="8" fill="#bbb"/>
${block}${mark}</svg>`
}

/**
 * A long page, 390 wide: `headtall-<height>-<at>` and `basetall-…` have a line of text every 60 and
 * differ in one button, `at` percent down. With `-thumb` it is the top of it, as thumbnails are.
 */
function tallPicture(name: string): string | undefined {
  const [, side, size, at, thumb] = /^(head|base)tall-(\d+)-(\d+)(-thumb)?/.exec(name) ?? []
  if (!size || !at) return undefined
  const height = Number(size)
  const shown = thumb ? Math.min(height, 585) : height
  const y = (height * Number(at)) / 100
  const lines = Array.from({ length: Math.floor(height / 60) }, (_, i) => {
    const top = 64 + i * 60
    return `<rect x="24" y="${top}" width="${160 + ((i * 67) % 180)}" height="8" fill="#bbb"/>
<text x="24" y="${top - 6}" font-size="12" fill="#333">Line ${i + 1}</text>`
  })
  const button = `<rect x="200" y="${y}" width="${side === 'head' ? 150 : 110}" height="32" fill="${side === 'head' ? '#16794c' : '#555'}"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="390" height="${shown}" viewBox="0 0 390 ${shown}">
<rect width="390" height="${height}" fill="#fff"/><rect width="390" height="40" fill="#567"/>${lines.join('')}${button}</svg>`
}

/**
 * Answers `/api/files/<name>` on the test server: image elements don't go through the faked `fetch`.
 * With `prefix`, only the names that start with it (the other tests have no images).
 */
export function fakeFiles(prefix = ''): Plugin {
  return {
    name: 'circi-fake-files',
    configureServer(server) {
      const asked = new Set<string>()
      server.middlewares.use('/api/files', (req, res, next) => {
        const name = (req.url ?? '').split(/[/?]/)[1] ?? ''
        if (!name.startsWith(prefix)) {
          next()
          return
        }
        // For tests of slow and lost images: `pic-slow-…` takes 1.5 s, `pic-never-…` as
        // long as a picture is taken (each holds one of the browser's few connections), `pic-broken-…` fails, and `pic-once-…` comes the second time it is asked for.
        const wait = name.startsWith('pic-never-') ? 6000 : name.startsWith('pic-slow-') ? 1500 : 0
        const lost =
          name.startsWith('pic-broken-') || (name.startsWith('pic-once-') && !asked.has(name))
        asked.add(name)
        if (lost) {
          res.statusCode = 500
          res.end()
          return
        }
        res.setHeader('content-type', 'image/svg+xml')
        if (wait) res.setHeader('cache-control', 'no-store')
        setTimeout(() => res.end(tallPicture(name) ?? picture(name)), wait)
      })
    },
  }
}
