import type { Plugin } from 'vite'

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
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
<rect width="400" height="300" fill="#fff"/><rect width="400" height="40" fill="hsl(${hue} 45% 55%)"/>
<rect x="24" y="64" width="220" height="16" fill="#333"/><rect x="24" y="96" width="352" height="8" fill="#bbb"/>
<rect x="24" y="116" width="300" height="8" fill="#bbb"/><rect x="24" y="136" width="330" height="8" fill="#bbb"/>
${block}${mark}</svg>`
}

/** Answers `/api/files/<name>` on the visual run's server: image elements don't go through the faked `fetch`. */
export function fakeFiles(): Plugin {
  return {
    name: 'circi-fake-files',
    configureServer(server) {
      server.middlewares.use('/api/files', (req, res) => {
        const name = (req.url ?? '').split(/[/?]/)[1] ?? ''
        res.setHeader('content-type', 'image/svg+xml')
        res.end(picture(name))
      })
    },
  }
}
