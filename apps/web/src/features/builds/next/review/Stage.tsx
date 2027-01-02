import type { Build } from '@circi/api'
import { Button, CompareHandle, Slider, StatusIcon } from '@circi/ui'
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
} from 'react'

import { fileUrl } from '#features/builds/api/index.ts'
import type { RegionSide } from '#features/builds/region-draft.ts'
import { unreadableReason } from '#features/builds/review-model.ts'
import type { ImageMode } from '#features/builds/search.ts'
import { type Annotations, RegionLayer, useRegionGesture } from '#features/regions/RegionLayer.tsx'
import { COMPARE_CONTROL_ATTRIBUTE } from '#lib/shortcuts.ts'
import { useStable } from '#lib/use-stable.ts'

import { type Area, seamBands } from '../seam.ts'
import { type Placing, PlacerBox } from './Placer.tsx'
import {
  areaCenter,
  type Box,
  type FileState,
  imageSize,
  inBand,
  type Panes,
  type Size,
  piecesOf,
  samePlace,
  viewOn,
} from './stage-model.ts'
import { scrollStage, viewOf } from './use-looked.ts'

import styles from './Stage.module.css'

const NO_AREAS: readonly Area[] = []
/** How far an arrow key moves the zoomed images, in px. */
const PAN = 80

/**
 * The screenshot, as large as the page allows, beside its baseline or over it. The seam between the
 * two marks the height of each changed area. Zoomed in, both move together.
 */
export function Stage(props: Stage.Props) {
  const { stageRef, shot, mode, panes, pane, canvas, scale, zoomed, area, flip } = props
  const areas = shot.changedAreas ?? NO_AREAS
  const focused = area === undefined ? undefined : areas[area]

  /** What showed of which screenshot, for the next way of comparing it. */
  const place = useRef<{ name: string; canvas: Size; view: Box } | undefined>(undefined)
  const notePlace = () => {
    const view = viewOf(stageRef.current, scale)
    if (view) place.current = { name: shot.name, canvas, view }
  }
  const onPlace = useStable(notePlace)

  // Zoomed in, the images scroll together, and the area in focus comes to the middle.
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return undefined
    let copying = false
    const onScroll = (event: Event) => {
      const from = event.target
      if (!(from instanceof HTMLElement) || !from.matches('[data-viewport]')) return
      onPlace()
      if (copying) return
      copying = true
      for (const other of viewports(stage)) {
        if (other !== from) other.scrollTo(from.scrollLeft, from.scrollTop)
      }
      requestAnimationFrame(() => {
        copying = false
      })
    }
    stage.addEventListener('scroll', onScroll, true)
    return () => stage.removeEventListener('scroll', onScroll, true)
  }, [stageRef, onPlace])
  /** What the stage was last scrolled for. */
  const drawn = useRef({ name: shot.name, scale, zoomed })
  // It opens where its first change is on screen, at the top if it is there. Compared another way,
  // it stays where the person was.
  useLayoutEffect(() => {
    const stage = stageRef.current
    const was = place.current
    const stays =
      was?.name === shot.name &&
      was.canvas.width === canvas.width &&
      was.canvas.height === canvas.height
    scrollStage(stage, TOP, scale)
    const view = viewOf(stage, scale)
    const to =
      view &&
      (stays ? samePlace(was.view, view, canvas) : viewOn(piecesOf(shot, canvas), view, TOP))
    if (to) scrollStage(stage, to, scale)
    drawn.current = { name: shot.name, scale, zoomed }
    notePlace()
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as it opens, not as it is zoomed
  }, [stageRef, shot.name, mode, panes, pane !== undefined, canvas.width, canvas.height])
  useLayoutEffect(() => {
    const was = drawn.current
    drawn.current = { name: shot.name, scale, zoomed }
    const center = focused ? areaCenter(focused, canvas) : undefined
    const view = viewOf(stageRef.current, scale)
    // Another way of comparing leaves it another size: nobody zoomed, so the place stays.
    const before = place.current
    if (!center && !zoomed && !was.zoomed && before?.name === shot.name && view) {
      if (was.scale !== scale)
        scrollStage(stageRef.current, samePlace(before.view, view, canvas), scale)
      notePlace()
      return
    }
    for (const el of viewports(stageRef.current)) {
      const [x, y] = [el.clientWidth / 2, el.clientHeight / 2]
      if (center) el.scrollTo(center.x * scale - x, center.y * scale - y)
      else if (was.name === shot.name && was.scale !== scale) {
        // What was in the middle stays there.
        const by = scale / was.scale
        el.scrollTo((el.scrollLeft + x) * by - x, (el.scrollTop + y) * by - y)
      }
    }
    notePlace()
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once for each area, and when zooming
  }, [stageRef, focused, scale, shot.name])

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const by = {
      ArrowLeft: [-PAN, 0],
      ArrowRight: [PAN, 0],
      ArrowUp: [0, -PAN],
      ArrowDown: [0, PAN],
    }[event.key]
    if (event.target !== event.currentTarget || !by || event.metaKey || event.ctrlKey) return
    if (event.altKey) return
    if (zoomed) viewports(event.currentTarget)[0]?.scrollBy(by[0] ?? 0, by[1] ?? 0)
    else if (by[1]) props.onStep(by[1] > 0 ? 1 : -1)
    else return
    event.preventDefault()
  }

  const marks = <Areas areas={areas} focused={area} shown={props.outlines} />
  const { files, stageKey, retry, onFile, onReload } = props
  const shared = {
    pane,
    canvas,
    scale,
    zoomed,
    flip,
    placing: props.placing,
    files,
    stageKey,
    retry,
    onFile,
    onReload,
  }
  const { base, head, diff } = shot
  const baseline = (
    <>
      <b>Baseline</b>
      {props.baselineFrom ? <span>{props.baselineFrom}</span> : null}
    </>
  )
  const thisBuild = (
    <>
      <b>This build</b>
      <code>{props.commit}</code>
    </>
  )
  // While the baseline lies over it, the picture says so where its own name was.
  const flipped = flip ? (
    <span className={styles.flipped}>
      <b>Baseline</b>
      {props.baselineFrom ? <span>{props.baselineFrom}</span> : null}
    </span>
  ) : null

  let content: ReactNode
  if (shot.status === 'failed') {
    content = (
      <div className={styles.message}>
        <StatusIcon status="failed" size={24} decorative />
        <h2>Couldn't read {shot.name}</h2>
        <p>
          The file isn't a PNG the server could decode, so there is nothing to compare or decide.
          The check can't pass until the build is uploaded again.
        </p>
        <code>{unreadableReason(shot.errorMessage)}</code>
      </div>
    )
  } else if (!props.comparable) {
    const image = head ?? base
    content = image ? (
      <Picture
        {...shared}
        side={head ? 'build' : 'baseline'}
        name={shot.name}
        image={image}
        annotations={props.annotations(head ? 'build' : 'baseline')}
        caption={
          <>
            <b>{head ? 'This build' : 'Baseline'}</b>
            <span>{props.soloNote}</span>
          </>
        }
      />
    ) : null
  } else if (base && head && mode === 'side') {
    content = (
      <>
        <Picture
          {...shared}
          flip={false}
          side="baseline"
          name={shot.name}
          image={base}
          caption={baseline}
          annotations={props.annotations('baseline')}
        >
          {marks}
        </Picture>
        {panes === 'beside' ? (
          <div className={styles.seam} role="group" aria-label="Changed areas">
            {zoomed
              ? null
              : seamBands(areas).map((band, i, all) => (
                  <button
                    key={band.top}
                    type="button"
                    aria-label={`Changed band ${i + 1} of ${all.length}`}
                    aria-pressed={inBand(band, area)}
                    style={{
                      top: `${band.top * 100}%`,
                      height: `${(band.bottom - band.top) * 100}%`,
                    }}
                    onClick={(event) =>
                      props.onArea(inBand(band, area) ? undefined : band.areas[0], event.detail > 0)
                    }
                  />
                ))}
          </div>
        ) : null}
        <Picture
          {...shared}
          side="build"
          name={shot.name}
          image={head}
          under={base}
          quietUnder
          caption={flipped ?? thisBuild}
          annotations={props.annotations('build')}
        >
          {marks}
        </Picture>
      </>
    )
  } else if (base && head && diff && mode === 'diff') {
    content = (
      <Picture
        {...shared}
        side="build"
        name={shot.name}
        image={head}
        under={base}
        annotations={props.annotations('build')}
        caption={
          <>
            {flipped ?? thisBuild}
            <span className={styles.mix} {...{ [COMPARE_CONTROL_ATTRIBUTE]: '' }}>
              <span aria-hidden="true">This build</span>
              <Slider
                label="How much of this build shows"
                min={0}
                max={100}
                step={10}
                value={props.mix}
                onValueChange={props.onMix}
              />
              <span aria-hidden="true">{props.mix}%</span>
            </span>
          </>
        }
      >
        <img
          key={`${stageKey}-${diff.sha256}`}
          src={imageUrl(diff.sha256, retry)}
          alt={`Changed pixels of ${shot.name}`}
          draggable={false}
          className={styles.cover}
          style={{
            ...boxStyle(imageSize(diff), scale),
            opacity: (props.peeking ? 0 : 100 - props.mix) / 100,
          }}
        />
        {marks}
      </Picture>
    )
  } else if (base && head) {
    const at = props.peeking ? 0 : props.split
    content = (
      <Picture
        {...shared}
        side="build"
        name={shot.name}
        image={head}
        under={base}
        annotations={props.annotations('build')}
        caption={
          <>
            {flipped ?? baseline}
            <span className={styles.end}>{thisBuild}</span>
          </>
        }
      >
        <img
          key={`${stageKey}-split-${base.sha256}`}
          src={imageUrl(base.sha256, retry)}
          alt={`${shot.name} in the baseline`}
          draggable={false}
          className={styles.cover}
          style={{
            ...boxStyle(imageSize(base), scale),
            clipPath: `inset(0 ${100 - (at * canvas.width) / imageSize(base).width}% 0 0)`,
          }}
        />
        <CompareHandle
          label="Divider between the baseline and this build"
          getValueText={(value) => `${value}% baseline, ${100 - value}% this build`}
          value={props.split}
          onValueChange={props.onSplit}
          {...{ [COMPARE_CONTROL_ATTRIBUTE]: '' }}
        />
      </Picture>
    )
  }

  return (
    // The keys on it only move what it shows; everything in it has a control of its own.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <section
      ref={stageRef}
      // A dialog gives the focus back to it, and the arrows move what it shows.
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      aria-label={shot.name}
      className={styles.stage}
      onKeyDown={onKeyDown}
      data-stage=""
      data-steady={props.steady ? '' : undefined}
      data-flip={flip ? '' : undefined}
      data-zoomed={zoomed ? '' : undefined}
      data-checkerboard={props.checkerboard ? '' : undefined}
    >
      {pane ? (
        <div className={styles.compare} data-panes={panes} data-mode={mode}>
          {content}
        </div>
      ) : null}
    </section>
  )
}

const TOP = { x: 0, y: 0 } as const

/** A browser may answer with the failure it remembers for an address: another try has its own. */
const imageUrl = (sha256: string, retry: number): string => {
  const url = fileUrl(sha256)
  return retry === 0 ? url : `${url}${url.includes('?') ? '&' : '?'}try=${retry}`
}

const viewports = (stage: HTMLElement | null) => [
  ...(stage?.querySelectorAll<HTMLElement>('[data-viewport]') ?? []),
]

const boxStyle = (size: Size, scale: number): CSSProperties => ({
  width: size.width * scale,
  height: size.height * scale,
})

/**
 * One image on the comparison's canvas, with its caption: `under` is the baseline that lies over it
 * while `flip`. A drag with the mouse draws a region; a finger scrolls.
 */
function Picture({
  side,
  name,
  image,
  under,
  caption,
  pane,
  canvas,
  scale,
  flip,
  placing,
  annotations,
  files,
  stageKey,
  retry,
  onFile,
  onReload,
  quietUnder = false,
  children,
}: Picture.Props) {
  const gesture = useRegionGesture(placing ? undefined : annotations)
  const box = useRef<HTMLDivElement>(null)
  const state = files[image.sha256]
  const size = imageSize(image)
  const placer = side === 'build' ? placing : undefined
  const { bind } = gesture
  return (
    <figure className={styles.picture}>
      <figcaption>{caption}</figcaption>
      <div
        className={styles.viewport}
        data-viewport=""
        style={{ maxWidth: pane?.width, maxHeight: pane?.height }}
      >
        <div className={styles.canvas} style={boxStyle(canvas, scale)}>
          {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events -- the placer's box has the keys */}
          <div
            ref={box}
            className={styles.image}
            style={boxStyle(size, scale)}
            data-draws={annotations && !placing ? '' : undefined}
            {...bind}
            onPointerDown={(event: PointerEvent<HTMLElement>) => {
              // A press on the slider's divider, on Load again, or a finger, draws nothing.
              const onControl =
                event.target instanceof Element &&
                event.target.closest(`[${COMPARE_CONTROL_ATTRIBUTE}], .${styles.lost}`)
              if (event.pointerType !== 'touch' && !onControl) bind.onPointerDown(event)
            }}
            onClick={placer ? (event) => placer.onTap(event, event.currentTarget) : undefined}
          >
            {state === 'failed' ? (
              <div className={styles.lost}>
                <p>Couldn't load {side === 'build' ? "this build's image" : 'the baseline'}.</p>
                <Button onClick={onReload}>Load again</Button>
              </div>
            ) : (
              <img
                key={`${stageKey}-${image.sha256}`}
                src={imageUrl(image.sha256, retry)}
                alt={`${name} in ${side === 'build' ? 'this build' : 'the baseline'}`}
                draggable={false}
                onLoad={(event) =>
                  onFile(image.sha256, 'loaded', {
                    width: event.currentTarget.naturalWidth,
                    height: event.currentTarget.naturalHeight,
                  })
                }
                onError={() => onFile(image.sha256, 'failed', undefined)}
              />
            )}
            {/* Without one of its own beside it, this picture speaks for the baseline. */}
            {under && !quietUnder && state !== 'failed' && files[under.sha256] === 'failed' ? (
              <div className={styles.lost} data-over="">
                <p>Couldn't load the baseline.</p>
                <Button onClick={onReload}>Load again</Button>
              </div>
            ) : null}
            {state === undefined ? <span className={styles.wait}>Loading…</span> : null}
            {/* Outlines of a picture that isn't there say nothing. */}
            {state === 'loaded' ? children : null}
            {under ? (
              <img
                key={`${stageKey}-flip-${under.sha256}`}
                src={imageUrl(under.sha256, retry)}
                alt=""
                draggable={false}
                className={styles.flip}
                style={boxStyle(imageSize(under), scale)}
                // Beside it, the baseline's own picture says how its image is doing.
                onLoad={quietUnder ? undefined : () => onFile(under.sha256, 'loaded', undefined)}
                onError={quietUnder ? undefined : () => onFile(under.sha256, 'failed', undefined)}
                data-on={flip ? '' : undefined}
              />
            ) : null}
            {annotations && !flip ? (
              <RegionLayer annotations={annotations} gesture={gesture} />
            ) : null}
            {placer ? <PlacerBox placing={placer} image={size} /> : null}
          </div>
        </div>
      </div>
    </figure>
  )
}

/** The outlines of the changed areas. The one in focus stays bright and the rest of the image dims. */
function Areas({ areas, focused, shown }: Areas.Props) {
  if (!shown && focused === undefined) return null
  return (
    <span
      className={styles.areas}
      aria-hidden="true"
      data-focus={focused === undefined ? undefined : ''}
    >
      {areas.map(([x, y, width, height], i) => (
        <i
          key={`${x}:${y}:${width}:${height}`}
          data-on={i === focused ? '' : undefined}
          style={{
            left: `${x * 100}%`,
            top: `${y * 100}%`,
            width: `${width * 100}%`,
            height: `${height * 100}%`,
          }}
        />
      ))}
    </span>
  )
}

namespace Areas {
  export interface Props {
    areas: readonly Area[]
    focused: number | undefined
    shown: boolean
  }
}

namespace Picture {
  export interface Props {
    side: RegionSide
    name: string
    image: Build.ImageRef
    under?: Build.ImageRef | undefined
    caption: ReactNode
    pane: Size | undefined
    canvas: Size
    scale: number
    zoomed: boolean
    flip: boolean
    placing: Placing | undefined
    annotations: Annotations | undefined
    files: Stage.Props['files']
    stageKey: string
    /** How many times the images were asked for again. */
    retry: number
    onFile: Stage.Props['onFile']
    onReload: () => void
    /** `under` is beside this picture too, which reports for it. */
    quietUnder?: boolean
    children?: ReactNode
  }
}

export namespace Stage {
  export interface Props {
    /** The stage takes the focus after a decision, so no button is pressed twice by mistake. */
    stageRef: RefObject<HTMLElement | null>
    shot: Build.DiffItem
    /** It has both images and the picture of their difference. */
    comparable: boolean
    mode: ImageMode
    panes: Panes
    /** The room of one pane; undefined until the stage is measured. */
    pane: Size | undefined
    canvas: Size
    scale: number
    zoomed: boolean
    area: number | undefined
    onArea: (area: number | undefined, pointer: boolean) => void
    outlines: boolean
    checkerboard: boolean
    /** The baseline lies over this build. */
    flip: boolean
    /** How much of this build shows in Diff, in percent. */
    mix: number
    onMix: (mix: number) => void
    /** Where the divider is in Slider, in percent from the left. */
    split: number
    onSplit: (split: number) => void
    /** This build is shown in full for now (Alt held). */
    peeking: boolean
    /** "#96 on main". */
    baselineFrom: string | undefined
    commit: string
    /** What to say beside a screenshot with nothing to compare. */
    soloNote: string
    annotations: (side: RegionSide) => Annotations | undefined
    placing: Placing | undefined
    /** How the images on the stage are doing, by hash (`useSight`). */
    files: Readonly<Record<string, FileState>>
    stageKey: string
    /** How many times the images were asked for again. */
    retry: number
    onFile: (sha256: string, state: FileState, size: Size | undefined) => void
    onReload: () => void
    /** It has been in sight for a moment (`useLooked`). */
    steady: boolean
    onStep: (step: 1 | -1) => void
  }
}
