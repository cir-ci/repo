import { Button, EmptyState } from '@circi/ui'
import { useNavigate } from '@tanstack/react-router'

import { workspaceItemLink } from './api.ts'
import { useWaiting } from './use-waiting.ts'

/**
 * A project's empty queue in the next design, where Triage is the whole workspace's: it is clear
 * only when nothing waits in the other projects either; otherwise the way to what does.
 */
export function NothingHere({ workspace, project, name }: NothingHere.Props) {
  const navigate = useNavigate()
  const { data } = useWaiting(workspace)
  const others = data?.counts.projects.filter((p) => p.slug !== project && p.open > 0) ?? []
  const waiting = others.reduce((n, p) => n + p.open, 0)
  if (data && waiting === 0)
    return (
      <EmptyState tone="success" title="Triage is clear">
        Flaky screenshots, missing baselines and failed builds on the default branch appear here.
      </EmptyState>
    )
  const [first] = others
  const item = data?.items.find((i) => i.project.slug !== project)
  return (
    <EmptyState
      tone="success"
      title={`Nothing waits in ${name}`}
      {...(first
        ? {
            action: (
              <Button
                variant="secondary"
                onClick={() =>
                  void navigate(
                    item
                      ? workspaceItemLink(workspace, item)
                      : {
                          to: '/$workspace/$project/triage',
                          params: { workspace, project: first.slug },
                        },
                  )
                }
              >
                Go to the next item
              </Button>
            ),
          }
        : {})}
    >
      {first
        ? `${waiting} ${waiting === 1 ? 'item waits' : 'items wait'} in ${others.length === 1 ? first.name : 'other projects'}.`
        : null}
    </EmptyState>
  )
}

export namespace NothingHere {
  export interface Props {
    workspace: string
    project: string
    /** The project's name. */
    name: string
  }
}
