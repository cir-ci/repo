/**
 * Where a capture goes, and what CirCI calls it. Pure string work, shared by the browser-side
 * matcher and the tests; it imports nothing, so a browser bundle can load it.
 */

/** A letter or digit of a script other than Latin: Hebrew, Japanese, Cyrillic, Arabic… */
const OTHER_SCRIPT = /(?=[\p{L}\p{N}])[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u

/**
 * Whether `text` is written, in part, in another script than Latin. Such names keep their letters;
 * the rest keep the rule they always had, accents dropped included (`café` is `caf`), because a name
 * that changed would lose its baseline.
 */
export function hasOtherScript(text: string): boolean {
  return OTHER_SCRIPT.test(text)
}

/** Whether the usual file system of this `process.platform` takes `A.png` and `a.png` for one file. */
export function ignoresCase(platform: string): boolean {
  return platform === 'darwin' || platform === 'win32'
}

/** Most bytes of one name of ours in a path: file systems stop at 255, and a suffix may follow. */
const MAX_PART_BYTES = 180

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

/** A letter of another script takes 2 to 4 bytes, so a test's title can pass what a file name may hold. */
export function shortenPart(part: string): string {
  if (byteLength(part) <= MAX_PART_BYTES) return part
  let kept = ''
  let bytes = 0
  for (const char of part) {
    bytes += byteLength(char)
    if (bytes > MAX_PART_BYTES) break
    kept += char
  }
  return `${kept}-${shortHash(part)}`
}

/** A few characters that differ for different texts (FNV-1a), the same everywhere and always. */
export function shortHash(text: string): string {
  let hash = 0x811c9dc5
  for (const byte of new TextEncoder().encode(text)) {
    hash = Math.imul(hash ^ byte, 0x01000193)
  }
  return (hash >>> 0).toString(36).padStart(7, '0')
}

/**
 * Vitest's own rule for a screenshot name: words kept, whitespace to dashes, the rest dropped.
 * Vitest's words are ASCII; with `letters`, those of every script are.
 */
function sanitize(input: string, letters: boolean): string {
  const dropped = letters ? /[^\p{L}\p{N}\p{M}_-]+/gu : /[^\w-]+/g
  const clean = (letters ? input.normalize('NFC') : input)
    .replace(/\s+/g, '-')
    .replace(dropped, '')
    .replace(/-{2,}/g, '-')
  return letters ? shortenPart(clean) : clean
}

/**
 * A screenshot's file name from the `name` given to `toMatchScreenshot`, or from the generated
 * `<describe> > <test> <n>` when none was given. The same rule Vitest applies to its own
 * references, so a name means the same file in both: `/` keeps folders, nothing escapes upward.
 * Unlike Vitest's, a part in another script than Latin keeps its letters.
 */
export function captureName(name: string): string {
  const given = withoutExtension(name)
    .split('/')
    .filter((part) => part !== '..' && part !== '.')
  const clean = (letters: (part: string) => boolean) =>
    given.map((part) => sanitize(part, letters(part))).filter((part) => part.length > 0)
  const kept = clean(hasOtherScript)
  // Nothing ASCII in it (`é`): this was never a name, so it can have its letters too.
  const parts = kept.length > 0 ? kept : clean(() => true)
  if (parts.length === 0) throw new Error(`"${name}" is not a usable screenshot name`)
  return parts.join('/')
}

function withoutExtension(name: string): string {
  return name.endsWith('.png') ? name.slice(0, -'.png'.length) : name
}

/**
 * Notes that `name` is about to be written to `path`, and throws when another name already was:
 * `price: 5` and `price: $5` are both `price-5`, and the second would silently replace the first.
 * The same name again is a retried test's. `ignoreCase` where the file system does (macOS, Windows):
 * `Button` and `button` are one file there.
 */
export function claimCapture(
  taken: Map<string, string>,
  path: string,
  name: string,
  ignoreCase = false,
): void {
  const own = withoutExtension(name)
  const key = ignoreCase ? path.toLowerCase() : path
  const other = taken.get(key)
  if (other !== undefined && other !== own) {
    throw new Error(
      `The screenshots "${other}" and "${own}" would both be saved as ${path.split('/').at(-1)}, the second over the first: give one a name that differs in its letters or digits`,
    )
  }
  taken.set(key, own)
}

/**
 * The path of a capture relative to the project root: `<dir>/<test file>/<name>.png`, with the test
 * file relative to the root too, so two tests with the same screenshot name never share a file.
 */
export function capturePath(dir: string, testFile: string, name: string): string {
  const file = testFile
    .split(/[\\/]/)
    .filter((part) => part.length > 0 && part !== '.' && part !== '..')
    .join('/')
  return `${dir.replace(/\/+$/, '')}/${file}/${captureName(name)}.png`
}

/** Where captures go unless told otherwise, relative to the project root. */
export const DEFAULT_DIR = '.circi/screenshots'

/**
 * The folder a tool owns inside the captures' folder: `.circi/screenshots/vitest`,
 * `.circi/screenshots/storybook`, `.circi/screenshots/cypress`. `dir` is the parent, the same for
 * every tool (`options.dir ?? DEFAULT_DIR`); a tool writes, cleans and uploads only its own
 * folder, so two tools in one project never upload or delete each other's captures. Names in CirCI
 * are relative to the tool's folder, so they don't carry the tool's name.
 */
export function toolDir(dir: string, tool: string): string {
  return `${dir.replace(/\/+$/, '')}/${tool}`
}

/** CSS that stops everything that moves or blinks, so a screenshot doesn't catch a frame halfway. */
export const STABILIZE_CSS = `
*, *::before, *::after {
  animation: none !important;
  transition: none !important;
  caret-color: transparent !important;
  scroll-behavior: auto !important;
}
`
