import type { Build, Review } from '@circi/api'
import { ConfirmDialog } from '@circi/ui'
import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useRef, useState } from 'react'

import {
  buildQuery,
  decisionQueue,
  keptNote,
  nothingDecided,
  seenBuild,
} from '#features/builds/api/index.ts'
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
export function useApproveBuild(data: Build.Detail): useApproveBuild.Result {
  const { build, project, diffs } = data
  const queryClient = useQueryClient()
  /** The build as it was when it asked; undefined while it doesn't. */
  const [asking, setAsking] = useState<Build.SeenBuild>()
  const [checking, setChecking] = useState(false)
  /** Nothing is sent after Cancel. */
  const turn = useRef(0)
  const close = () => {
    turn.current += 1
    setChecking(false)
    setAsking(undefined)
  }
  const { workspaceSlug: workspace, slug } = project
  const { number } = build
  const approval = useChange({
    what: 'approve the build',
    send: (seen: Build.SeenBuild) => {
      const input: Build.ReviewInput = { state: 'approved', seen }
      return post<Review.Decided>(projectPath(workspace, slug, 'builds', number, 'review'), input)
    },
    patches: () => [
      patchOf<Build.Detail>(keys.build(workspace, slug, number), (d) =>
        withBuildDecision(d, 'approved'),
      ),
    ],
    refresh: () => [...reviewChanged(workspace, slug, number), keys.projects()],
    said: (answer) => ({
      message: answer.leftOut
        ? nothingDecided('approved', answer.leftOut, number)
        : `Approved build #${number}${keptNote(answer)}`,
      undo: answer.undo,
      scope: { workspace, project: slug },
    }),
    queue: () => decisionQueue(workspace, slug),
  })
  const possible = isUnchanged({ build, diffs })
  const confirm = async () => {
    if (checking || !asking) return
    const mine = turn.current
    setChecking(true)
    try {
      const now = await queryClient.fetchQuery({
        ...buildQuery(workspace, slug, number),
        staleTime: 0,
      })
      if (mine !== turn.current) return
      if (isUnchanged(now)) void approval.run(asking)
      else toast(`Nothing approved: build #${number} changed since you were asked`)
    } catch (error) {
      if (mine !== turn.current) return
      toast.failed('approve the build', error)
    }
    close()
  }
  return {
    possible,
    ask: (as = data) => {
      if (possible) setAsking(seenBuild(as))
    },
    question: (
      <ConfirmDialog
        open={asking !== undefined}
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
    /** About the build on the page, or as it was there when a menu opened. */
    ask: (as?: Build.Detail) => void
    /** The dialog; render it once. */
    question: ReactNode
  }
}
