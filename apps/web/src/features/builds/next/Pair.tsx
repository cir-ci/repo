import type { Build } from '@circi/api'

import { fileUrl } from '#features/builds/api/index.ts'

import { seamBands } from './seam.ts'

import styles from './Pair.module.css'

/** Keeps the image's room until it has loaded. */
const room = (image: { width: number | null; height: number | null }) =>
  image.width && image.height ? { width: image.width, height: image.height } : {}

const address = (image: { sha256: string; thumbnail?: string | null }) =>
  fileUrl(image.thumbnail ?? image.sha256)

/** A screenshot and its baseline side by side, small, with the seam between them: where it changed. */
export function Pair({ shot }: Pair.Props) {
  const { base, head, name } = shot
  if (!base || !head) {
    const only = head ?? base
    return only ? (
      <span className={styles.one}>
        <img src={address(only)} alt={name} {...room(only)} />
      </span>
    ) : null
  }
  return (
    <span className={styles.pair}>
      <img src={address(base)} alt={`${name} in the baseline`} {...room(base)} />
      <span className={styles.seam} aria-hidden="true">
        {seamBands(shot.changedAreas ?? []).map((band) => (
          <i
            key={band.top}
            style={{ top: `${band.top * 100}%`, height: `${(band.bottom - band.top) * 100}%` }}
          />
        ))}
      </span>
      <img src={address(head)} alt={`${name} in this build`} {...room(head)} />
    </span>
  )
}

export namespace Pair {
  export interface Props {
    shot: Pick<Build.DiffItem, 'name' | 'base' | 'head' | 'changedAreas'>
  }
}
