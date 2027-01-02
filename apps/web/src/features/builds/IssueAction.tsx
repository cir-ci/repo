import type { Build } from '@circi/api'
import { Button } from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { type ReactNode, useState } from 'react'

import { isActive } from '#features/builds/api/index.ts'
import { issuePreview, issuesQuery, useCreateIssue } from '#features/builds/api/issues.ts'

import { CreateIssueDialog } from './CreateIssueDialog.tsx'

/**
 * "Create issue" in the review header, for the selected snapshot (the whole build when none is
 * selected). Shown only when the project has a tracker (Linear or Jira) mapped, so a project
 * without one sees nothing.
 */
export function IssueAction(props: IssueAction.Props) {
  const { ask, dialog } = useIssueAction(props)
  return (
    <>
      {ask ? <Button onClick={ask}>Create issue</Button> : null}
      {dialog}
    </>
  )
}

/** The same for a menu: `ask` opens the dialog (absent without a tracker); render `dialog` beside it. */
export function useIssueAction({ data, snapshotName }: IssueAction.Props): {
  ask: (() => void) | undefined
  dialog: ReactNode
} {
  const { project, build } = data
  const { data: issues } = useQuery({
    ...issuesQuery(project.workspaceSlug, project.slug, build.number),
    enabled: !isActive(build.status) && build.status !== 'expired',
  })
  const create = useCreateIssue(project.workspaceSlug, project.slug, build.number)
  const [open, setOpen] = useState(false)
  if (!issues || issues.trackers.length === 0) return { ask: undefined, dialog: null }
  const preview = issuePreview(data, snapshotName, window.location.origin)

  return {
    ask: () => {
      create.reset()
      setOpen(true)
    },
    dialog: (
      <CreateIssueDialog
        // A new selection starts a new draft.
        key={snapshotName ?? ''}
        open={open}
        trackers={issues.trackers}
        snapshotName={snapshotName}
        defaultTitle={preview.title}
        description={preview.description}
        pending={create.isPending}
        error={create.error}
        onCancel={() => setOpen(false)}
        onCreate={(input, onCreated) =>
          create.mutate(input, {
            onSuccess: (issue) => {
              onCreated(issue)
              setOpen(false)
            },
          })
        }
      />
    ),
  }
}

export namespace IssueAction {
  export interface Props {
    data: Build.Detail
    snapshotName: string | null
  }
}
