import type { Triage, TriageKind } from '@circi/api'
import { Avatar, type Menu, NavItem, RowMenuIcon, Select, StatusIcon } from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import {
  type NavigateOptions,
  useNavigate,
  useParams,
  useRouterState,
} from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'

import { areaOf } from '#app/next/areas.ts'
import {
  DrawerBar,
  DrawerBody,
  DrawerEmpty,
  DrawerHead,
  DrawerList,
  DrawerNote,
  DrawerQuery,
  DrawerRow,
  DrawerSection,
  useDrawerFind,
} from '#app/next/DrawerParts.tsx'
import { QueuePartError } from '#app/next/QueueParts.tsx'
import { useSidebarModel } from '#features/sidebar/api.ts'
import { useWorkspaces } from '#features/sidebar/use-workspaces.ts'
import { authClient } from '#lib/auth-client.ts'
import { Age } from '#lib/RelativeTime.tsx'
import { useSelectionStore } from '#lib/stores/selection-store.ts'
import { useChosenWorkspace } from '#lib/stores/workspace-store.ts'
import { searchText } from '#lib/use-resting-write.ts'
import { useShownSelection } from '#lib/use-selection-in-address.ts'

import {
  itemId,
  itemSubtitle,
  itemTitle,
  KIND_STATUS,
  readWorkspaceItemId,
  rotationText,
  snoozedText,
  triageItemLink,
  triageQuery,
  workspaceItemId,
  workspaceItemLink,
} from './api.ts'
import { useHandledStore } from './handled-store.ts'
import { useTriageActions } from './use-triage-actions.ts'
import { sectionKey, useTriageSections } from './use-triage-sections.ts'

const ALL = '__all__'

/**
 * Triage's drawer: what waits by kind, then what is snoozed, in every project of the workspace or in
 * the one that is chosen. On Triage it is the page's own queue.
 */
export function TriageDrawer() {
  const { workspace } = useWorkspaces(useChosenWorkspace())
  return workspace ? (
    <Lists key={workspace.slug} workspace={workspace.slug} />
  ) : (
    <DrawerHead title="Triage" />
  )
}

function Lists({ workspace }: { workspace: string }) {
  const navigate = useNavigate()
  const params = useParams({ strict: false })
  const location = useRouterState({ select: (s) => s.location })
  const onPage = areaOf(location.pathname) === 'triage' && params.workspace === workspace
  const project = onPage ? params.project : undefined
  const shownId = useShownSelection(searchText(location.search, 'item'))
  const shown = onPage ? shownId : undefined
  const getId = project === undefined ? workspaceItemId : itemId
  const { data: session } = authClient.useSession()
  const me = session?.user

  const find = useDrawerFind('triage items', onPage)
  const q = find.text.trim()
  const [asked, setAsked] = useState<ReadonlySet<TriageKind>>(new Set())
  const { query, settled, sections, total, projects } = useTriageSections({
    workspace,
    project,
    find: q,
    asked,
  })
  const actions = useTriageActions({
    workspace,
    me,
    // The page's selection moves on only when it is this one (`useQueuePane`).
    leave: (item) => useSelectionStore.getState().leave?.(getId(item)),
    onHandled: useHandledStore((s) => s.addHandled),
  })

  // Whose turn it is in the project on screen.
  const about = project ?? readWorkspaceItemId(shown)?.project
  const rotation = useQuery({
    ...triageQuery(workspace, about ?? ''),
    enabled: project !== undefined,
  }).data?.rotation
  const all = useSidebarModel(workspace).data?.projects ?? []
  const name = all.find((p) => p.slug === about)?.name
  const turn = rotation ? rotationText(rotation, me?.id) : undefined
  const note = turn && name ? `${name}. ${turn}.` : turn
  const waiting = (slug: string) => projects.find((p) => p.slug === slug)?.open ?? 0

  const choose = (value: string) =>
    void navigate(
      value === ALL
        ? { to: '/workspaces/$workspace/triage', params: { workspace } }
        : { to: '/$workspace/$project/triage', params: { workspace, project: value } },
    )

  return (
    <>
      <DrawerHead title="Triage" actions={find.button} />
      {all.length > 1 || project !== undefined || find.field ? (
        <DrawerBar>
          {all.length > 1 || project !== undefined ? (
            <Select
              label="Project"
              hideLabel
              items={[
                { value: ALL, label: 'All projects' },
                ...all.map((p) => ({
                  value: p.slug,
                  label: waiting(p.slug) > 0 ? `${p.name} ${waiting(p.slug)}` : p.name,
                })),
              ]}
              value={project ?? ALL}
              onValueChange={choose}
            />
          ) : null}
          {find.field}
        </DrawerBar>
      ) : null}
      {note ? <DrawerNote>{note}</DrawerNote> : null}
      <DrawerBody current={`${project ?? ''}/${shown ?? ''}`}>
        <DrawerQuery<unknown> query={query} announce="Loading triage">
          {() => (
            <>
              {total === 0 && settled ? (
                <DrawerEmpty
                  title={
                    project === undefined ? 'Triage is clear' : 'Nothing waits in this project'
                  }
                >
                  Flaky screenshots, missing baselines and failed builds land here.
                </DrawerEmpty>
              ) : null}
              {total > 0 && sections.length === 0 ? (
                <DrawerEmpty title="No triage item matches" />
              ) : null}
              {sections.map((s) => (
                <DrawerSection
                  key={s.id}
                  id={sectionKey(s.id)}
                  label={s.label}
                  count={s.count}
                  startsOpen={s.startsOpen}
                >
                  <Rows section={s} onAsk={(kind) => setAsked((kinds) => new Set(kinds).add(kind))}>
                    {s.items.map((i) => (
                      <Row
                        key={workspaceItemId(i)}
                        item={i}
                        link={
                          project === undefined
                            ? workspaceItemLink(workspace, i, q)
                            : triageItemLink(workspace, i, q)
                        }
                        menu={actions.menu(i)}
                        current={getId(i) === shown}
                        inProject={project !== undefined}
                      />
                    ))}
                  </Rows>
                </DrawerSection>
              ))}
            </>
          )}
        </DrawerQuery>
      </DrawerBody>
    </>
  )
}

/** A section's rows: at once when they came with the first answer, otherwise as its own list loads. */
function Rows({ section: { id, label, list, more }, onAsk, children }: Rows.Props) {
  const rows = (
    <>
      <DrawerList label={label}>{children}</DrawerList>
      {more?.failed && !more.loading ? (
        <QueuePartError
          onRetry={() => {
            void more.fetchNextPage?.()
          }}
        >
          The rest couldn't be loaded.
        </QueuePartError>
      ) : more ? (
        <NavItem
          more
          icon={<RowMenuIcon />}
          onClick={() => {
            if (more.fetchNextPage) void more.fetchNextPage()
            else if (id !== 'snoozed') onAsk(id)
          }}
        >
          {more.loading ? 'Loading' : 'Show more'}
        </NavItem>
      ) : null}
    </>
  )
  return list ? (
    <DrawerQuery<unknown> query={list} announce={`Loading ${label.toLowerCase()}`} rows={2}>
      {() => rows}
    </DrawerQuery>
  ) : (
    rows
  )
}

namespace Rows {
  export interface Props {
    section: useTriageSections.Section
    /** The rest of a kind, whose own list isn't loaded yet. */
    onAsk: (kind: TriageKind) => void
    children: ReactNode
  }
}

function Row({ item, link, menu, current, inProject }: Row.Props) {
  const [now] = useState(() => Date.now())
  const says = item.snoozed ? snoozedText(item, now) : itemSubtitle(item)
  return (
    <DrawerRow
      link={link}
      current={current}
      menu={menu}
      // The group's heading already says it.
      lead={<StatusIcon status={KIND_STATUS[item.kind]} size={16} decorative />}
      title={itemTitle(item)}
      detail={inProject ? says : `${item.project.name} · ${says}`}
      meta={item.snoozed ? undefined : <Age iso={item.build.createdAt} />}
      trail={
        item.assignee ? (
          <Avatar
            type="user"
            id={item.assignee.id}
            name={item.assignee.name}
            image={item.assignee.image}
            size={20}
          />
        ) : undefined
      }
    />
  )
}

namespace Row {
  export interface Props {
    item: Triage.Item
    link: NavigateOptions
    menu: readonly Menu.Entry[]
    current: boolean
    /** The list is one project's, so the row doesn't name it. */
    inProject: boolean
  }
}
