/** Longest build title kept, in characters. Long enough for any real pull request title. */
export const MAX_BUILD_TITLE = 200

/** Control characters; Postgres refuses NUL in text. */
// oxlint-disable-next-line no-control-regex -- control characters are what it removes
const CONTROL = /[\u0000-\u001f\u007f-\u009f]+/g
/**
 * Invisible marks that reorder or hide the text around them (bidirectional marks and overrides,
 * zero-width spaces, soft hyphens, annotation and tag characters). The zero-width joiner and
 * non-joiner stay: emoji and some scripts need them.
 */
const INVISIBLE =
  /[\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb\u{e0000}-\u{e007f}]+/gu
/** Something a reader sees: not a space, a joiner, a filler or the blank Braille pattern. */
const VISIBLE = /[^\s\p{Default_Ignorable_Code_Point}\u2800]/u

/**
 * A build's title from text anyone can write (a pull request title, a commit message): its first
 * line with something on it, spaces collapsed, at most `MAX_BUILD_TITLE` characters. Null when
 * nothing is left. It stays plain text: whoever shows it escapes it.
 */
export function buildTitle(text: string | null | undefined): string | null {
  if (!text) return null
  // Far more than a title needs, so a huge message costs nothing.
  for (const line of text.slice(0, 10_000).split(/\r\n|[\n\r\u2028\u2029]/)) {
    const clean = line
      .replace(INVISIBLE, '')
      .replace(CONTROL, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\p{Surrogate}/gu, '\ufffd')
    if (!VISIBLE.test(clean)) continue
    const chars = Array.from(clean)
    return chars.length <= MAX_BUILD_TITLE
      ? clean
      : `${chars
          .slice(0, MAX_BUILD_TITLE - 1)
          .join('')
          .trimEnd()}…`
  }
  return null
}
