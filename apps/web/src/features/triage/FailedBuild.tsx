import { Button, CommandBlock } from '@circi/ui'

import { QueuePanel } from '#app/next/QueueParts.tsx'
import { toast } from '#lib/toast.ts'

import { missingShards, shardNames } from './failure.ts'

import styles from './FailedBuild.module.css'

/**
 * How to get out of a failed build on the default branch, step by step. Only what CirCI knows: which
 * shards never came, for which commit, and whether the comparison can run again.
 */
export function FailedBuild({
  error,
  commitSha,
  branch,
  author,
  canRerun,
  onRerun,
}: FailedBuild.Props) {
  const shards = missingShards(error)
  const commit = (
    <>
      commit <code className={styles.mono}>{commitSha.slice(0, 7)}</code>
      {branch ? (
        <>
          {' '}
          on <code className={styles.mono}>{branch}</code>
        </>
      ) : null}
      {author ? ` by ${author}` : null}
    </>
  )
  return (
    <QueuePanel title="Fix it">
      <ol className={styles.steps}>
        {shards ? (
          <>
            <li>
              <b>Find the CI job that uploads {shardNames(shards.missing)}</b>
              <p>
                It should have run for {commit}, and it failed or never started. All {shards.total}{' '}
                shards have to arrive.
              </p>
            </li>
            <li>
              <b>Check what it runs</b>
              <p>Each job uploads its own shard, from its own folder of screenshots.</p>
              {shards.missing.slice(0, 3).map((n) => (
                <CommandBlock
                  key={n}
                  className={styles.command ?? ''}
                  command={`circi upload ./screenshots --shard ${n}/${shards.total}`}
                  label={`the command of shard ${n}`}
                  onCopy={(copied) =>
                    copied ? toast('Command copied') : toast.error("Couldn't copy the command")
                  }
                />
              ))}
            </li>
          </>
        ) : canRerun ? null : (
          <li>
            <b>Find the CI job that uploads the screenshots</b>
            <p>It ran for {commit}. Its log says why the upload stopped.</p>
          </li>
        )}
        {canRerun ? (
          <li>
            <b>Compare again</b>
            <p>Every screenshot of {commit} is here, so the comparison can run again.</p>
            {onRerun ? <Button onClick={onRerun}>Re-run comparison</Button> : null}
          </li>
        ) : (
          <li>
            <b>Run the CI workflow again</b>
            <p>
              This build is closed, so it has to be uploaded again. It leaves Triage once a newer
              build{branch ? ` on ${branch}` : ''} finishes.
            </p>
          </li>
        )}
      </ol>
    </QueuePanel>
  )
}

export namespace FailedBuild {
  export interface Props {
    /** Why it failed, as the server stored it. */
    error: string | null
    commitSha: string
    branch: string | null
    /** Who made the commit, when it is known. */
    author?: string | undefined
    canRerun: boolean
    /** Without it the last step has no button (the Inbox, where the item can't be compared again). */
    onRerun?: (() => void) | undefined
  }
}
