import type { Build } from '@circi/api'
import { Footprint, ScreenshotPair, StatusIcon } from '@circi/ui'
import type { NavigateOptions } from '@tanstack/react-router'

import { ShotCell, ShotGrid } from '#app/next/QueueParts.tsx'
import { fileUrl } from '#features/builds/api/index.ts'
import {
  DIFF_LABEL,
  screenshotStatus,
  shotDecision,
  shotReview,
} from '#features/builds/diff-status.ts'
import { needsDecision, shotBadge } from '#features/builds/review-model.ts'

const RANK: Partial<Record<Build.DiffItem['status'] & string, number>> = { changed: 0, added: 1 }
const rank = (d: Build.DiffItem) => (d.status ? (RANK[d.status] ?? 2) : 2)

/** The screenshots a build changed, the one named `first` before the others, then the largest change. */
export const changedShots = (diffs: readonly Build.DiffItem[], first?: string): Build.DiffItem[] =>
  diffs
    .filter(needsDecision)
    .toSorted(
      (a, b) =>
        Number(b.name === first) - Number(a.name === first) ||
        rank(a) - rank(b) ||
        (b.score ?? 0) - (a.score ?? 0),
    )

/** Changed screenshots before and after, each a link to itself in the build's review. */
export function ChangedShots({
  detail,
  shots,
  label,
  columns,
  footprints = false,
  linkTo,
  onOpen,
}: ChangedShots.Props) {
  const review = shotReview(detail.build)
  return (
    <ShotGrid label={label} columns={shots.length > 1 ? columns : 1}>
      {shots.map((shot) => {
        const status = shot.status ?? 'unchanged'
        const decision = shotDecision(shot, review)
        return (
          <ShotCell
            key={shot.id}
            link={linkTo(shot.name)}
            {...(onOpen ? { onOpen } : {})}
            lead={
              <StatusIcon
                status={screenshotStatus(status, decision)}
                size={16}
                label={decision === 'pending' ? DIFF_LABEL[status] : decision}
              />
            }
            name={shot.name}
            figure={
              <>
                {footprints && status === 'changed' ? (
                  <Footprint status={status} footprint={shot.footprint ?? null} />
                ) : null}
                {status === 'changed' ? shotBadge(shot) : DIFF_LABEL[status]}
              </>
            }
          >
            <ScreenshotPair
              before={picture(shot.base, `${shot.name} in the baseline`)}
              after={picture(shot.head, `${shot.name} in this build`)}
              areas={shot.changedAreas}
            />
          </ShotCell>
        )
      })}
    </ShotGrid>
  )
}

const picture = (image: Build.DiffItem['base'], alt: string): ScreenshotPair.Picture | null =>
  image && {
    src: fileUrl(image.sha256),
    thumbnail: image.thumbnail === null ? null : fileUrl(image.thumbnail),
    alt,
    width: image.width,
    height: image.height,
  }

export namespace ChangedShots {
  export interface Props {
    detail: Build.Detail
    shots: readonly Build.DiffItem[]
    /** Names the list. */
    label: string
    columns: 1 | 2
    /** Draws where each one changed beside its percentage. */
    footprints?: boolean
    linkTo: (shot: string) => NavigateOptions
    /** One is about to be opened here. */
    onOpen?: () => void
  }
}
