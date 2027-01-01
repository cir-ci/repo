import type { Plugin } from 'vite'

/**
 * Keeps the next design's styles out of what everyone loads first. The shared parts have them in
 * one block at the end of their stylesheets (`:where(:root[data-circi-design='next']) { … }`), and
 * most of those stylesheets are in the first load. The build takes the blocks out of the files
 * index.html links, and only a browser with the switch on loads them, before its first paint.
 *
 * Which rule wins between two of the same weight goes by their order, and the blocks sit between
 * the other rules. So the file for the switch has all the rules of the first load in their old
 * order, not only the blocks: loaded after the others, it gives exactly the styles of one file. It
 * costs a browser with the switch on a second copy; the others nothing. In `vite dev` and in the
 * tests the blocks stay where they are. All of this goes when the design ships.
 */

const SWITCH = '[data-circi-design='
/** The next design's stand-in font: a `@font-face` can't sit under an attribute. */
const FALLBACK_FONT = /^@font-face\{[^}]*Libre Franklin Fallback/

/** A stylesheet's top-level statements, in order. */
export function statements(css: string): string[] {
  const found: string[] = []
  let depth = 0
  let start = 0
  let quote = ''
  for (let i = 0; i < css.length; i++) {
    const c = css[i]
    if (c === '\\') i++
    else if (quote) quote = c === quote ? '' : quote
    else if (c === '"' || c === "'") quote = c
    else if (c === '{') depth++
    else if ((c === '}' && --depth === 0) || (c === ';' && depth === 0)) {
      found.push(css.slice(start, i + 1))
      start = i + 1
    }
  }
  if (css.slice(start).trim()) found.push(css.slice(start))
  return found
}

/** The selectors of a rule, or undefined for an at-rule. */
function selectors(statement: string): string[] | undefined {
  if (statement.startsWith('@')) return undefined
  const list = statement.slice(0, statement.indexOf('{'))
  const parts: string[] = ['']
  let depth = 0
  for (const c of list) {
    if ('(['.includes(c)) depth++
    if (')]'.includes(c)) depth--
    if (c === ',' && depth === 0) parts.push('')
    else parts[parts.length - 1] += c
  }
  return parts
}

/** Whether a statement does nothing while the switch is off. */
export function onlyNext(statement: string): boolean {
  if (FALLBACK_FONT.test(statement)) return true
  const own = selectors(statement)
  if (own) return own.every((s) => s.includes(SWITCH) && !s.includes(`:not(${SWITCH}`))
  if (!/^@(media|supports|container)/.test(statement)) return false
  const inner = statements(statement.slice(statement.indexOf('{') + 1, -1))
  return inner.length > 0 && inner.every((s) => onlyNext(s))
}

/** The first load's stylesheets without the next design's rules, and the one file for the switch. */
export function splitNext(sheets: readonly string[]): { today: string[]; next: string } {
  const all = sheets.map((css) => statements(css))
  return {
    today: all.map((list) => list.filter((s) => !onlyNext(s)).join('')),
    // The other fonts are declared already, and declaring them again would load them again.
    next: all
      .flat()
      .filter((s) => !s.startsWith('@font-face') || onlyNext(s))
      .join(''),
  }
}

/**
 * Loads `href` only under the switch. Written by the parser, right after the stylesheets it goes
 * with, so the browser paints nothing before it has arrived and nothing flashes.
 */
export const nextStylesTag = (href: string) =>
  `<script>if(document.documentElement.getAttribute('data-circi-design')==='next')document.write('<link rel="stylesheet" crossorigin href="${href}">')</script>`

export function nextStyles(): Plugin {
  return {
    name: 'circi-next-styles',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const page = bundle['index.html']
        if (page?.type !== 'asset') return this.error('index.html is not in the build')
        const html = String(page.source)
        const sheets = [...html.matchAll(/<link rel="stylesheet"[^>]*href="\/([^"]+\.css)"[^>]*>/g)]
        const files = sheets.map(([, name = '']) => {
          const file = bundle[name]
          return file?.type === 'asset' ? file : this.error(`${name} is not in the build`)
        })
        const { today, next } = splitNext(files.map((f) => String(f.source)))
        for (const [i, file] of files.entries()) file.source = today[i]!
        const id = this.emitFile({ type: 'asset', name: 'next-styles.css', source: next })
        page.source = html.replace(
          '</head>',
          `  ${nextStylesTag(`/${this.getFileName(id)}`)}\n  </head>`,
        )
        return undefined
      },
    },
  }
}
