import type { Triage, TriageKind } from '@circi/api'
import { Avatar, NavItem, RowMenuIcon, StatusIcon, type Status } from '@circi/ui'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useParams, useRouterState } from '@tanstack/react-router'
import { type ReactNode, useEffect, useState } from 'react'

import { areaOf } from '#app/next/areas.ts'
import {
  DrawerBody,
  DrawerEmpty,
  DrawerHead,
  DrawerList,
  DrawerNote,
  DrawerQuery,
  DrawerRow,
  DrawerSection,
} from '#app/next/DrawerParts.tsx'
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
  KIND_LABEL,
  KIND_ORDER,
  rotationText,
  snoozedText,
  triageItemLink,
  triageQuery,
  workspaceTriageList,
  workspaceTriageQuery,
} from './api.ts'

const KIND_STATUS: Record<TriageKind, Status> = {
  flaky: 'flaky',
  no_baseline: 'no-baseline',
  failed: 'failed',
}

/** Triage's drawer: what waits in every project of the workspace, by kind, then what is snoozed. */
export function TriageDrawer() {
  const { workspace } = useWorkspaces(useChosenWorkspace())
  return (
    <>
      <DrawerHead title="Triage" />
      {workspace ? <Lists key={workspace.slug} workspace={workspace.slug} /> : null}
    </>
  )
}

function Lists({ workspace }: { workspace: string }) {
  const params = useParams({ strict: false })
  const location = useRouterState({ select: (s) => s.location })
  const onPage = areaOf(location.pathname) === 'triage'
  const project = onPage && params.workspace === workspace ? params.project : undefined
  const shown = useShownSelection(searchText(location.search, 'item'))
  const item = project === undefined ? undefined : shown
  const { data: session } = authClient.useSession()
  const rotation = useQuery({
    ...triageQuery(workspace, project ?? ''),
    enabled: project !== undefined,
  }).data?.rotation
  const name = useSidebarModel(workspace).data?.projects.find((p) => p.slug === project)?.name
  const turn = rotation ? rotationText(rotation, session?.user.id) : undefined
  const note = turn && name ? `${name}. ${turn}.` : turn
  const query = useQuery(workspaceTriageQuery(workspace))
  // An old answer, or one a refresh couldn't confirm, doesn't get to say that nothing waits.
  const settled = !query.isError && (query.isFetchedAfterMount || !query.isFetching)
  const [snoozedOpen, setSnoozedOpen] = useState(false)
  const snoozed = useInfiniteQuery({
    ...workspaceTriageList(workspace, 'snoozed'),
    enabled: snoozedOpen,
  })

  const rows = (items: readonly Triage.Item[]) =>
    items.map((i) => (
      <Row
        key={`${i.project.slug}/${itemId(i)}`}
        workspace={workspace}
        item={i}
        current={i.project.slug === project && itemId(i) === item}
      />
    ))

  return (
    <>
      {note ? <DrawerNote>{note}</DrawerNote> : null}
      <DrawerBody current={`${project ?? ''}/${item ?? ''}`}>
        <DrawerQuery query={query} announce="Loading triage">
          {({ items, counts }) => (
            <>
              {counts.open.total === 0 && settled ? (
                <DrawerEmpty title="Triage is clear">
                  Flaky screenshots, missing baselines and failed builds land here.
                </DrawerEmpty>
              ) : null}
              {KIND_ORDER.filter((kind) => counts.open[kind] > 0).map((kind) => (
                <DrawerSection
                  key={kind}
                  id={`triage-${kind}`}
                  label={KIND_LABEL[kind]}
                  count={counts.open[kind]}
                >
                  <Kind
                    workspace={workspace}
                    kind={kind}
                    first={items.filter((i) => i.kind === kind)}
                    count={counts.open[kind]}
                    rows={rows}
                  />
                </DrawerSection>
              ))}
              {counts.snoozed > 0 ? (
                <DrawerSection
                  id="triage-snoozed"
                  label="Snoozed"
                  count={counts.snoozed}
                  startsOpen={false}
                >
                  <WhileShown onChange={setSnoozedOpen} />
                  <DrawerQuery query={snoozed} announce="Loading what is snoozed">
                    {(asleep) => (
                      <>
                        <DrawerList label="Snoozed">
                          {rows(asleep.pages.flatMap((p) => p.items))}
                        </DrawerList>
                        {snoozed.hasNextPage ? <More query={snoozed} /> : null}
                      </>
                    )}
                  </DrawerQuery>
                </DrawerSection>
              ) : null}
            </>
          )}
        </DrawerQuery>
      </DrawerBody>
    </>
  )
}

/**
 * One kind's rows: those that came with the first answer, and its own list once that isn't all of
 * them (at once when none came, otherwise when the person asks for more).
 */
function Kind({ workspace, kind, first, count, rows }: Kind.Props) {
  const [asked, setAsked] = useState(false)
  const whole = first.length >= count
  const own = useInfiniteQuery({
    ...workspaceTriageList(workspace, kind),
    enabled: !whole && (asked || first.length === 0),
  })
  const label = KIND_LABEL[kind]
  if (whole) return <DrawerList label={label}>{rows(first)}</DrawerList>
  if (first.length > 0 && !own.data)
    return (
      <>
        <DrawerList label={label}>{rows(first)}</DrawerList>
        <More
          query={{
            isFetchingNextPage: own.isFetching,
            fetchNextPage: async () => {
              if (asked) await own.refetch()
              else setAsked(true)
            },
          }}
        />
      </>
    )
  return (
    <DrawerQuery query={own} announce={`Loading ${label.toLowerCase()}`} rows={2}>
      {(list) => (
        <>
          <DrawerList label={label}>{rows(list.pages.flatMap((p) => p.items))}</DrawerList>
          {own.hasNextPage ? <More query={own} /> : null}
        </>
      )}
    </DrawerQuery>
  )
}

namespace Kind {
  export interface Props {
    workspace: string
    kind: TriageKind
    /** Its items among the workspace's first ones. */
    first: readonly Triage.Item[]
    /** How many there are. */
    count: number
    rows: (items: readonly Triage.Item[]) => ReactNode
  }
}

/** Says when the section around it is unfolded, so what is in it loads only then. */
function WhileShown({ onChange }: { onChange: (shown: boolean) => void }) {
  useEffect(() => {
    onChange(true)
    return () => onChange(false)
  }, [onChange])
  return null
}

function More({ query }: More.Props) {
  return (
    <NavItem more icon={<RowMenuIcon />} onClick={() => void query.fetchNextPage()}>
      {query.isFetchingNextPage ? 'Loading' : 'Show more'}
    </NavItem>
  )
}

namespace More {
  export interface Props {
    query: { fetchNextPage: () => Promise<unknown>; isFetchingNextPage: boolean }
  }
}

function Row({ workspace, item, current }: Row.Props) {
  const [now] = useState(() => Date.now())
  const setOpening = useSelectionStore((s) => s.setOpening)
  return (
    <DrawerRow
      link={triageItemLink(workspace, item)}
      onOpen={() => setOpening({ list: 'triage', id: itemId(item) })}
      current={current}
      // The group's heading already says it.
      lead={<StatusIcon status={KIND_STATUS[item.kind]} size={16} decorative />}
      title={itemTitle(item)}
      detail={`${item.project.name} · ${item.snoozed ? snoozedText(item, now) : itemSubtitle(item)}`}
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
    workspace: string
    item: Triage.Item
    current: boolean
  }
}
