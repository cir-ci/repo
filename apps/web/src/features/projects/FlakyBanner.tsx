import { flakyReasonText } from '@circi/core'
import { Banner, Link, Tooltip } from '@circi/ui'
import { useQuery } from '@tanstack/react-query'

import { flakyQuery } from '#features/projects/api/index.ts'
import { useClientLink } from '#lib/use-client-link.ts'

import styles from './ProjectPage.module.css'

/**
 * A project's flaky screenshots in one line (a phone's screen is short): the count and a way to
 * Triage, which lists each screenshot with its reason and where to ignore the part that changes.
 */
export function FlakyBanner({ workspace, project, defaultBranch }: FlakyBanner.Props) {
  const clientLink = useClientLink()
  const { data: flaky } = useQuery(flakyQuery(workspace, project))
  if (!flaky || flaky.flaky.length === 0) return null
  return (
    <Banner
      tone="flaky"
      action={
        <Link
          className={styles.openTriage}
          {...clientLink({
            to: '/$workspace/$project/triage',
            params: { workspace, project },
          })}
        >
          Open Triage <span aria-hidden="true">↗</span>
        </Link>
      }
    >
      <Tooltip
        content={`These change with no code change on ${defaultBranch ?? 'the default branch'}: ${flaky.flaky
          .map((f) => `${f.name} (${flakyReasonText(f.reason, { inline: true })})`)
          .join(', ')}. They are probably not stable (a clock, an animation, random content).`}
      >
        <strong>
          {flaky.flaky.length} flaky {flaky.flaky.length === 1 ? 'screenshot' : 'screenshots'}
        </strong>
      </Tooltip>
    </Banner>
  )
}

export namespace FlakyBanner {
  export interface Props {
    workspace: string
    project: string
    defaultBranch: string | undefined
  }
}
