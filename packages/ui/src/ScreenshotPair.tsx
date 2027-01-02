import styles from './ScreenshotPair.module.css'

/** Where the changed areas lie from top to bottom, as `[from, to]` fractions, joined where they touch. */
export function seamBands(
  areas: readonly (readonly [x: number, y: number, width: number, height: number])[],
): [number, number][] {
  const bands: [number, number][] = []
  for (const [, y, , height] of areas.toSorted((a, b) => a[1] - b[1])) {
    const last = bands.at(-1)
    if (last && y <= last[1]) last[1] = Math.max(last[1], y + height)
    else bands.push([y, y + height])
  }
  return bands
}

/** How high a brief's pictures get, as a share of their width; a longer screenshot is cut there. */
const MAX_RATIO = 1.05
/** A thumbnail is the top of the screenshot, up to this share of its width (`makeThumbnail`). */
const THUMB_RATIO = 1.5

type Areas = NonNullable<ScreenshotPair.Props['areas']>

/**
 * Which part of a long screenshot a brief shows, from `top` to `top + height` (fractions of the
 * canvas, whose height is `ratio` times its width). The top of it, unless nothing changed there:
 * then the first change, with a little above it.
 */
export function pairView(ratio: number, areas: Areas): pairView.Result {
  const bands = seamBands(areas)
  const height = Math.min(1, MAX_RATIO / ratio)
  const first = bands[0]?.[0] ?? 0
  const end = bands.at(-1)?.[1] ?? 0
  const top = first < height ? 0 : Math.min(1 - height, first - height / 5)
  return {
    top,
    height,
    bands: bands
      .filter(([from]) => from < top + height)
      .map(([from, to]) => [(from - top) / height, (Math.min(to, top + height) - top) / height]),
    from: top > 0 ? first : undefined,
    // A rounding error is no change.
    more: end > top + height + 0.001,
  }
}

export namespace pairView {
  export interface Result {
    top: number
    height: number
    /** The marks, as fractions of the part that shows. */
    bands: [number, number][]
    /** Where the first change is, when the part that shows isn't the top. */
    from: number | undefined
    /** There are changes below the part that shows. */
    more: boolean
  }
}

/** What a cut picture doesn't show, in words; nothing when it shows every change. */
function viewNote(view: pairView.Result, known: boolean): string {
  if (!known) return view.height < 1 ? 'Only the top of the screenshot' : ''
  const where = view.from === undefined ? '' : `${Math.round(view.from * 100)}% down the screenshot`
  const more = view.more ? 'More changes further down' : ''
  return where && more ? `${where}. ${more}` : where || more
}

/**
 * A screenshot before and after, with the seam between them: a line that is marked at the heights
 * where the two differ. With only one picture (an added or removed screenshot) it is that picture,
 * in half the width. Each picture says what it is in its `alt`; the seam is decoration.
 *
 * The pictures are drawn on the canvas they were compared on (as large as the larger of the two),
 * so the marks are beside what changed. A brief (`sm`) cuts a long one to the part that changed and
 * says so. Without the pictures' sizes that can't be known: then a brief has no marks.
 */
export function ScreenshotPair({ before, after, areas, size = 'sm' }: ScreenshotPair.Props) {
  const only = before && after ? undefined : (after ?? before)
  const canvas = canvasOf([before, after])
  const ratio = canvas ? canvas.height / canvas.width : 1
  const cuts = size === 'sm' && canvas !== undefined
  const view = pairView(cuts ? ratio : Math.min(ratio, MAX_RATIO), (!only && areas) || [])
  const part = cuts ? { canvas, view } : undefined
  if (!before || !after)
    return only ? (
      <span className={styles.root} data-size={size} data-single="">
        <Picture {...only} part={part} />
        {cuts && view.height < 1 ? (
          <span className={styles.note}>{viewNote(view, false)}</span>
        ) : null}
      </span>
    ) : null
  const bands = cuts ? view.bands : size === 'lg' ? seamBands(areas ?? []) : []
  const note = cuts ? viewNote(view, Boolean(areas)) : ''
  const scaled = size === 'lg' ? canvas : undefined
  return (
    <span className={styles.root} data-size={size} data-sized={canvas ? '' : undefined}>
      <Picture {...before} part={part} scaled={scaled} />
      <span className={styles.seam} aria-hidden="true">
        {bands.map(([from, to]) => (
          <i key={from} style={{ top: `${from * 100}%`, height: `${(to - from) * 100}%` }} />
        ))}
      </span>
      <Picture {...after} part={part} scaled={scaled} />
      {note ? <span className={styles.note}>{note}</span> : null}
    </span>
  )
}

interface Canvas {
  width: number
  height: number
}

function canvasOf(pictures: readonly (ScreenshotPair.Picture | null)[]): Canvas | undefined {
  const there = pictures.filter((p) => p !== null)
  if (there.some((p) => !p.width || !p.height)) return undefined
  return {
    width: Math.max(...there.map((p) => p.width ?? 0)),
    height: Math.max(...there.map((p) => p.height ?? 0)),
  }
}

function Picture({ src, thumbnail, alt, width, height, part, scaled }: PictureProps) {
  const image = {
    className: styles.picture,
    alt,
    loading: 'lazy' as const,
    decoding: 'async' as const,
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
  }
  if (!part)
    return (
      <img
        {...image}
        src={scaled ? src : (thumbnail ?? src)}
        {...(scaled && width ? { style: { width: `${(width / scaled.width) * 100}%` } } : {})}
      />
    )
  const { canvas, view } = part
  const shown = canvas.height * view.height
  const own = { width: width ?? canvas.width, height: height ?? canvas.height }
  const small =
    thumbnail && view.top === 0 && own.width * THUMB_RATIO >= Math.min(own.height, shown)
  // A thumbnail is shorter than the screenshot it stands for.
  const drawn = small ? Math.min(own.height, own.width * THUMB_RATIO) : own.height
  return (
    <span className={styles.part} style={{ aspectRatio: `${canvas.width} / ${shown}` }}>
      <img
        {...image}
        src={small ? thumbnail : src}
        style={{
          width: `${(own.width / canvas.width) * 100}%`,
          // Not by the image's own shape: the marks are right before it has loaded, too.
          height: `${(drawn / shown) * 100}%`,
          top: `${(-view.top / view.height) * 100}%`,
        }}
      />
    </span>
  )
}

interface PictureProps extends ScreenshotPair.Picture {
  /** The part of the canvas a brief shows. */
  part?: { canvas: Canvas; view: pairView.Result } | undefined
  /** The canvas, for whole pictures. */
  scaled?: Canvas | undefined
}

export namespace ScreenshotPair {
  export interface Picture {
    src: string
    /** A smaller image of its top, used where that is all that shows. */
    thumbnail?: string | null | undefined
    alt: string
    /** Its size in pixels: for the room it takes, and where its changes are. */
    width?: number | null | undefined
    height?: number | null | undefined
  }
  export interface Props {
    /** The baseline; null for an added screenshot. */
    before: Picture | null
    /** This build; null for a removed one. */
    after: Picture | null
    /** `changedAreas` of the comparison; without it the seam is a plain line. */
    areas?:
      | readonly (readonly [x: number, y: number, width: number, height: number])[]
      | null
      | undefined
    /** `sm`: a long one is cut to the part that changed (a brief). `lg`: a wider seam, the whole picture. */
    size?: 'sm' | 'lg'
  }
}
