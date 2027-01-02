import { Banner, Button, PaneDrawer, Skeleton, StatusIcon, Text } from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { buildQuery } from '#features/builds/api/index.ts'
import { buildState } from '#features/builds/build-state.ts'
import { screenshotStatus, shotDecision } from '#features/builds/diff-status.ts'
import type { BuildRow } from '#features/builds/list/use-build-actions.tsx'
import { canDecideBuild, groupShots, orderShots, shotBadge } from '#features/builds/review-model.ts'
import { useClientLink } from '#lib/use-client-link.ts'

import { BuildFacts } from '../BuildFacts.tsx'
import { Pair } from '../Pair.tsx'

import styles from './BuildPeek.module.css'

/** The most screenshots a peek shows; the build has the rest. */
const SHOWN = 6
/** J held down passes many builds: the one it rests on is loaded. */
const REST_MS = 150

/**
 * A look at the selected build beside the list: its changed screenshots next to their baselines, and
 * where it comes from. It follows J and K, and the list keeps the keyboard.
 */
export function BuildPeek({ workspace, project, build: b, onApprove, onClose }: BuildPeek.Props) {
  const clientLink = useClientLink()
  const link = clientLink({
    to: '/$workspace/$project/builds/$number',
    params: { workspace, project, number: String(b.number) },
  })
  const state = buildState(b)
  const changes = b.counts.changed + b.counts.added + b.counts.removed
  const rested = useRested(b.id)
  const { data, error } = useQuery({
    ...buildQuery(workspace, project, b.number),
    enabled: rested,
  })
  const shots = data
    ? orderShots(groupShots(data.diffs)).filter((d) => d.status !== 'unchanged')
    : []
  return (
    <PaneDrawer
      open
      wide
      focusOnOpen={false}
      onClose={onClose}
      title={
        <a className={styles.title} {...link}>
          <StatusIcon status={state.status} label={state.label} />
          <span>{b.title ? `#${b.number}` : ''}</span>
          <b>{b.title ?? `Build #${b.number}`}</b>
        </a>
      }
      footer={
        <div className={styles.foot}>
          <Button {...link} aria-keyshortcuts="Enter">
            Open
          </Button>
          {onApprove && canDecideBuild(b) && b.reviewStatus !== 'approved' ? (
            <Button variant="primary" onClick={() => onApprove(b)}>
              {changes > 1 ? `Approve all ${changes}` : 'Approve'}
            </Button>
          ) : null}
        </div>
      }
    >
      <div>
        {data?.build.errorMessage ? (
          <div className={styles.part}>
            <Banner tone="danger">{data.build.errorMessage}</Banner>
          </div>
        ) : null}
        {error && !data ? (
          <div className={styles.part}>
            <Text tone="failed" role="alert">
              Couldn't load the screenshots
            </Text>
          </div>
        ) : null}
        {!data && !error && changes > 0 ? (
          <div className={styles.part} aria-busy="true">
            <Skeleton width="100%" height={140} />
          </div>
        ) : null}
        {shots.slice(0, SHOWN).map((d) => (
          <a
            key={d.id}
            className={styles.shot}
            {...clientLink({
              to: '/$workspace/$project/builds/$number',
              params: { workspace, project, number: String(b.number) },
              search: { shot: d.name },
            })}
          >
            <span className={styles.head}>
              {d.status ? (
                <StatusIcon status={screenshotStatus(d.status, shotDecision(d, b.reviewStatus))} />
              ) : null}
              <b>{d.name}</b>
              <span className={styles.badge}>{shotBadge(d)}</span>
            </span>
            <Pair shot={d} />
          </a>
        ))}
        {shots.length > SHOWN ? (
          <p className={styles.more}>{shots.length - SHOWN} more in the build</p>
        ) : null}
        {state.kind === 'no_changes' ? (
          <p className={styles.more}>
            {b.counts.total === 1
              ? 'Its screenshot matches the baseline.'
              : `All ${b.counts.total} screenshots match the baseline.`}
          </p>
        ) : null}
        <div className={styles.part}>
          <BuildFacts build={b} baseline={data?.baseline} />
        </div>
      </div>
    </PaneDrawer>
  )
}

/** Whether `id` has been the one for a moment. */
function useRested(id: string): boolean {
  const [rested, setRested] = useState<string>()
  useEffect(() => {
    const timer = setTimeout(() => setRested(id), rested === undefined ? 0 : REST_MS)
    return () => clearTimeout(timer)
  }, [id, rested])
  return rested === id
}

export namespace BuildPeek {
  export interface Props {
    workspace: string
    project: string
    build: BuildRow
    /** Absent where builds can't be decided (a list of every project). */
    onApprove?: ((build: BuildRow) => void) | undefined
    onClose: () => void
  }
}
