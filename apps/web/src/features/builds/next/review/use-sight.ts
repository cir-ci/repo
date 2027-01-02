import type { Build } from '@circi/api'
import { useState, useSyncExternalStore } from 'react'

import { type FileState, seenKey, type Sight, sightOf, type Size } from './stage-model.ts'

interface Held {
  key: string | undefined
  attempt: number
  files: Readonly<Record<string, FileState>>
}

/**
 * Whether the screenshot on the stage is in sight (`sightOf`). `shot` is undefined without a stage;
 * its images report here as they load. What was looked at is `useLooked`.
 */
export function useSight(
  shot: Build.DiffItem | undefined,
  { covered, baselineOnly }: { covered: boolean; baselineOnly: boolean },
): useSight.Result {
  const key = shot && seenKey(shot)
  const [held, setHeld] = useState<Held>({ key, attempt: 0, files: {} })
  if (held.key !== key) setHeld({ key, attempt: 0, files: {} })
  const files = held.key === key ? held.files : NONE
  /** The real size of images stored without one. */
  const [sizes, setSizes] = useState<Readonly<Record<string, Size>>>({})
  const visible = useSyncExternalStore(
    onVisibility,
    () => document.visibilityState !== 'hidden',
    () => true,
  )
  const sight = shot
    ? sightOf(shot, files, { covered: covered || !visible, baselineOnly })
    : 'covered'
  return {
    sight,
    sizes,
    files,
    stageKey: `${key}:${held.attempt}`,
    retry: held.attempt,
    onFile: (sha256, state, size) => {
      setHeld((was) =>
        was.key === key && was.files[sha256] !== state
          ? { ...was, files: { ...was.files, [sha256]: state } }
          : was,
      )
      if (size) setSizes((was) => (was[sha256] ? was : { ...was, [sha256]: size }))
    },
    reload: () => setHeld((was) => ({ ...was, attempt: was.attempt + 1, files: {} })),
  }
}

const NONE: Held['files'] = {}

const onVisibility = (onChange: () => void) => {
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}

/** Below this the drawer lies over the page (`PaneFrame`), and over the stage with it. */
const OVER_QUERY = '(max-width: 1199.98px)'
const onOver = (onChange: () => void) => {
  const query = window.matchMedia(OVER_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

export const useDrawerCovers = (): boolean =>
  useSyncExternalStore(
    onOver,
    () => window.matchMedia(OVER_QUERY).matches,
    () => false,
  )

/** What to say instead of approving; `failed` ones are asked about. */
export const NOT_YET: Record<Exclude<Sight, 'seen' | 'failed' | 'baseline-failed'>, string> = {
  loading: 'This screenshot is still loading',
  'baseline-loading': 'The baseline is still loading',
  'baseline-only': 'You are looking at the baseline. Show this build to approve it.',
  covered: 'Close the drawer to see the screenshot first',
}

export namespace useSight {
  export interface Result {
    sight: Sight
    sizes: Readonly<Record<string, Size>>
    files: Readonly<Record<string, FileState>>
    /** The `key` of the images on the stage: each screenshot, and each try, loads its own. */
    stageKey: string
    /** How many times they were asked for again. */
    retry: number
    onFile: (sha256: string, state: FileState, size: Size | undefined) => void
    /** Loads the images on the stage again. */
    reload: () => void
  }
}
