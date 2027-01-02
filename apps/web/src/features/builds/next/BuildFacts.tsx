import type { Build } from '@circi/api'
import { Avatar } from '@circi/ui'

import { RelativeTime } from '#lib/RelativeTime.tsx'

import styles from './BuildFacts.module.css'

/** Where a build comes from: its pull request, branch, commit, author, time and baseline. */
export function BuildFacts({ build: b, baseline, children }: BuildFacts.Props) {
  const author = b.author ? (b.author.name ?? b.author.login) : undefined
  return (
    <dl className={styles.facts}>
      {b.prNumber ? (
        <>
          <dt>Pull request</dt>
          <dd>#{b.prNumber}</dd>
        </>
      ) : null}
      {b.name === 'default' ? null : (
        <>
          <dt>Name</dt>
          <dd>{b.name}</dd>
        </>
      )}
      {b.branch ? (
        <>
          <dt>Branch</dt>
          <dd className={styles.code} title={b.branch}>
            {b.branch}
          </dd>
        </>
      ) : null}
      <dt>Commit</dt>
      <dd className={styles.code} title={b.commitSha}>
        {b.commitSha.slice(0, 7)}
      </dd>
      {b.author && author ? (
        <>
          <dt>Author</dt>
          <dd>
            <span aria-hidden="true">
              <Avatar type="user" id={b.author.login} name="" image={null} size={20} />
            </span>
            {author}
          </dd>
        </>
      ) : null}
      <dt>Uploaded</dt>
      <dd>
        <RelativeTime iso={b.createdAt} />
      </dd>
      {baseline ? (
        <>
          <dt>Baseline</dt>
          <dd>
            Build #{baseline.number}
            {baseline.branch ? ` on ${baseline.branch}` : ''}
          </dd>
        </>
      ) : null}
      {children}
    </dl>
  )
}

export namespace BuildFacts {
  export interface Props {
    build: Pick<
      Build.ListItem,
      'prNumber' | 'name' | 'branch' | 'commitSha' | 'author' | 'createdAt'
    >
    baseline?: Build.Detail['baseline'] | undefined
    /** More `dt` and `dd` pairs. */
    children?: React.ReactNode
  }
}
