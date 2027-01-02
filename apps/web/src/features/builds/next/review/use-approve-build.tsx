import type { Build, Review } from '@circi/api'
import { ConfirmDialog } from '@circi/ui'
import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useRef, useState } from 'react'

import { buildQuery, decisionQueue, keptNote } from '#features/builds/api/index.ts'
import { withBuildDecision } from '#features/builds/api/optimistic.ts'
import { buildHeading } from '#features/builds/build-title.ts'
import { isUnchanged } from '#features/builds/review-model.ts'
import { projectPath } from '#lib/api-paths.ts'
import { post } from '#lib/http.ts'
import { reviewChanged } from '#lib/live-keys.ts'
import { patchOf } from '#lib/optimistic.ts'
import { keys } from '#lib/query-keys.ts'
import { toast } from '#lib/toast.ts'
import { useChange } from '#lib/use-change.ts'

/**
 * Approving a build without changes, in a project that doesn't do so by itself. It asks first, and
 * approves only if the build is still without changes by then.
 */
export function useApproveBuild({ build, project, diffs }: Build.Detail): useApproveBuild.Result {
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState(false)
  const [checking, setChecking] = useState(false)
  /** Nothing is sent after Cancel. */
  const turn = useRef(0)
  const close = () => {
    turn.current += 1
    setChecking(false)
    setAsking(false)
  }
  const { workspaceSlug: workspace, slug } = project
  const { number } = build
  const approval = useChange({
    what: 'approve the build',
    send: () =>
      post<Review.Decided>(projectPath(workspace, slug, 'builds', number, 'review'), {
        state: 'approved',
      }),
    patches: () => [
      patchOf<Build.Detail>(keys.build(workspace, slug, number), (d) =>
        withBuildDecision(d, 'approved'),
      ),
    ],
    refresh: () => [...reviewChanged(workspace, slug, number), keys.projects()],
    said: (answer) => ({
      message: `Approved build #${number}${keptNote(answer)}`,
      undo: answer.undo,
      scope: { workspace, project: slug },
    }),
    queue: () => decisionQueue(workspace, slug),
  })
  const possible = isUnchanged({ build, diffs })
  const confirm = async () => {
    if (checking) return
    const mine = turn.current
    setChecking(true)
    try {
      const now = await queryClient.fetchQuery({
        ...buildQuery(workspace, slug, number),
        staleTime: 0,
      })
      if (mine !== turn.current) return
      if (isUnchanged(now)) void approval.run(undefined)
      else toast(`Nothing approved: build #${number} changed since you were asked`)
    } catch (error) {
      if (mine !== turn.current) return
      toast.failed('approve the build', error)
    }
    close()
  }
  return {
    possible,
    ask: () => {
      if (possible) setAsking(true)
    },
    question: (
      <ConfirmDialog
        open={asking}
        onOpenChange={(open) => {
          if (!open) close()
        }}
        title={`Approve build #${number}?`}
        description={`${buildHeading(number, build.title)}. It has no changed screenshots.`}
        confirmLabel="Approve"
        confirmVariant="primary"
        loading={checking}
        onConfirm={() => void confirm()}
      />
    ),
  }
}

export namespace useApproveBuild {
  export interface Result {
    /** The build is one that a person approves as a whole. */
    possible: boolean
    ask: () => void
    /** The dialog; render it once. */
    question: ReactNode
  }
}
