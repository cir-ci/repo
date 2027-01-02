import type { Build } from '@circi/api'
import type { Menu } from '@circi/ui'
import { type ReactNode, useEffect, useRef, useState } from 'react'

import { canDecideBuild } from '#features/builds/review-model.ts'
import {
  useBulkRequestReview,
  useBulkReview,
  useRejectReasonRequired,
} from '#features/projects/api/index.ts'
import { MemberPicker } from '#features/reviews/MemberPicker.tsx'
import { useSaveView } from '#features/views/api.ts'
import { SaveViewDialog } from '#features/views/SaveViewDialog.tsx'
import { copyLinkItem, copyText, menuEntries, openInNewTabItem, separator } from '#lib/row-menu.ts'
import { useListStore } from '#lib/stores/list-store.ts'
import { toast } from '#lib/toast.ts'

import type { BuildFilters } from './builds-filters.ts'
import { BulkRejectDialog } from './BulkRejectDialog.tsx'

/** A build in either list: a workspace-wide one also names its project. */
export type BuildRow = Build.ListItem & { project?: { slug: string; name: string } }

export const countText = (n: number) => `${n} ${n === 1 ? 'build' : 'builds'}`

/**
 * What can be done to the builds of a list: decide them, ask for a review, save the filters as a
 * view, and a row's right-click menu. Both designs' lists use it. `dialogs` goes anywhere in the
 * page. Bulk decisions are one project's (a single transaction): without a project the list only
 * browses.
 */
export function useBuildActions({
  workspace,
  project,
  filters,
  onFiltersChange,
  builds,
  onOpen,
}: useBuildActions.Options): useBuildActions.Result {
  const scoped = project !== undefined
  const selected = useListStore((s) => s.checked)
  const setChecked = useListStore((s) => s.setChecked)
  // The builds the open reject dialog is for.
  const [rejecting, setRejecting] = useState<readonly BuildRow[]>()
  // The builds the reject and request-review dialogs act on: the selection (from the bulk bar) or one row (from its menu).
  const [target, setTarget] = useState<readonly BuildRow[]>([])
  const [picking, setPicking] = useState(false)
  const [saving, setSaving] = useState(false)

  const bulk = useBulkReview(workspace, project ?? '')
  const reasonRequired = useRejectReasonRequired(workspace, project ?? '')
  const bulkRequest = useBulkRequestReview(workspace, project ?? '')
  const saveView = useSaveView(workspace)
  const chosen = builds.filter((b) => selected.has(b.id))

  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  /**
   * Makes a change to these builds. They are unticked in the same step, so what is ticked while it
   * is on its way is never lost to a late answer; a refusal ticks them again, to try once more.
   */
  const act = async (rows: readonly BuildRow[], change: () => Promise<boolean>) => {
    const ticked = rows.map((b) => b.id).filter((id) => selected.has(id))
    setChecked(ticked, false)
    const made = await change()
    if (!made && mounted.current) setChecked(ticked, true)
    return made
  }
  /** The builds of `rows` a decision goes to, and how many it leaves out (the server would refuse them all). */
  const decided = (rows: readonly BuildRow[]) => {
    const buildIds = rows.filter(canDecideBuild).map((b) => b.id)
    return { buildIds, leftOut: rows.length - buildIds.length }
  }
  const approve = (rows: readonly BuildRow[]) =>
    void act(rows, () => bulk.run({ ...decided(rows), decision: 'approved' }))
  const reject = (rows: readonly BuildRow[], reason: string) =>
    void act(rows, () =>
      bulk.run({ ...decided(rows), decision: 'rejected', ...(reason ? { reason } : {}) }),
    ).then((made) => {
      // Only the dialog that asked for it, not one opened since.
      if (made) setRejecting((shown) => (shown === rows ? undefined : shown))
    })
  const askReject = (rows: readonly BuildRow[]) => {
    setTarget(rows)
    setRejecting(rows)
  }
  const askReview = (rows: readonly BuildRow[]) => {
    setTarget(rows)
    setPicking(true)
  }

  /**
   * What a right click on a row acts on: the whole selection when the row is in it, else that
   * row alone (the selection is left as it is).
   */
  const actOn = (b: BuildRow): readonly BuildRow[] => (selected.has(b.id) ? chosen : [b])

  const rowMenu = (b: BuildRow, href: string): Menu.Entry[] => {
    const rows = actOn(b)
    const many = rows.length > 1
    const noun = many ? countText(rows.length) : `build ${b.number}`
    const decidable = rows.filter(canDecideBuild).length
    return menuEntries([
      { label: 'Open', onSelect: () => onOpen(b) },
      openInNewTabItem(href),
      copyLinkItem(href),
      b.commitSha
        ? { label: 'Copy commit SHA', onSelect: () => void copyText(b.commitSha, 'Commit SHA') }
        : null,
      // Reviewing is one project's (a single transaction); a workspace-wide list only browses.
      scoped && separator,
      scoped &&
        decidable > 0 && {
          label: many ? `Approve ${countText(decidable)}` : 'Approve',
          onSelect: () => approve(rows),
        },
      scoped &&
        decidable > 0 && {
          label: many ? `Reject ${countText(decidable)}` : 'Reject',
          tone: 'danger',
          onSelect: () => askReject(rows),
        },
      scoped && {
        label: many ? `Request review of ${noun}` : 'Request review',
        onSelect: () => askReview(rows),
      },
      Boolean(b.branch || b.author) && separator,
      b.branch
        ? {
            label: `Filter by branch ${b.branch}`,
            onSelect: () => onFiltersChange({ ...filters, branch: b.branch ?? '' }),
          }
        : null,
      b.author
        ? {
            label: `Filter by ${b.author.name ?? b.author.login}`,
            onSelect: () => onFiltersChange({ ...filters, author: b.author?.login ?? '' }),
          }
        : null,
    ])
  }

  const dialogs = (
    <>
      <BulkRejectDialog
        open={rejecting !== undefined}
        count={target.filter(canDecideBuild).length}
        pending={bulk.pending}
        reasonRequired={reasonRequired}
        onCancel={() => setRejecting(undefined)}
        onReject={(reason) => reject(target, reason)}
      />
      <MemberPicker
        workspace={workspace}
        project={project}
        open={picking}
        onOpenChange={setPicking}
        onPick={(reviewer) =>
          void act(target, () => bulkRequest.run({ buildIds: target.map((b) => b.id), reviewer }))
        }
      />
      <SaveViewDialog
        open={saving}
        filters={filters}
        pending={saveView.isPending}
        error={saveView.error?.message}
        onCancel={() => setSaving(false)}
        onSave={(name) =>
          saveView.mutate(
            { name, project, filters },
            {
              onSuccess: () => {
                setSaving(false)
                toast(`Saved view ${name}`)
              },
            },
          )
        }
      />
    </>
  )

  return {
    chosen,
    undecidable: chosen.filter((b) => !canDecideBuild(b)).length,
    failed: bulk.error ?? bulkRequest.error,
    approve,
    askReject,
    askReview,
    rowMenu,
    saveView: () => setSaving(true),
    dialogs,
  }
}

export namespace useBuildActions {
  export interface Options {
    workspace: string
    project: string | undefined
    filters: BuildFilters
    onFiltersChange: (filters: BuildFilters) => void
    /** The builds of the list, in the order shown. */
    builds: readonly BuildRow[]
    onOpen: (build: BuildRow) => void
  }
  export interface Result {
    /** The ticked builds, in the list's order. */
    chosen: readonly BuildRow[]
    /** How many of them nobody can review (still processing, failed). */
    undecidable: number
    /** The last refusal, until the next change. */
    failed: Error | null | undefined
    approve: (rows: readonly BuildRow[]) => void
    /** Opens the reason dialog. */
    askReject: (rows: readonly BuildRow[]) => void
    /** Opens the picker of who to ask. */
    askReview: (rows: readonly BuildRow[]) => void
    rowMenu: (build: BuildRow, href: string) => Menu.Entry[]
    /** Opens the dialog that saves the filters as a view. */
    saveView: () => void
    dialogs: ReactNode
  }
}
