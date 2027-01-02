import type { Triage, TriageKind } from '@circi/api'
import { flakyEvidence, flakyReasonText } from '@circi/core'
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  Kbd,
  NoResults,
  StatusIcon,
  TriageIcon,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import {
  KeyHint,
  QueueArticle,
  QueueBar,
  QueueBarSpace,
  QueueFacts,
  QueueHead,
  QueueLoading,
  QueuePanel,
  QueuePartError,
  useOpenList,
} from '#app/next/QueueParts.tsx'
import { baselineLink } from '#features/baselines/links.ts'
import { buildQuery, fileUrl } from '#features/builds/api/index.ts'
import { useCrumbNames } from '#features/projects/crumb-names.ts'
import { authClient } from '#lib/auth-client.ts'
import { useDocumentTitle } from '#lib/document-title.ts'
import { useFindParam } from '#lib/find.ts'
import { PageHeading } from '#lib/PageHeading.tsx'
import { QueryBoundary } from '#lib/QueryBoundary.tsx'
import { useNow } from '#lib/RelativeTime.tsx'
import { useShortcutHandlers } from '#lib/shortcuts.ts'
import { SnoozeMenu } from '#lib/SnoozeMenu.tsx'
import { useActionTarget } from '#lib/use-action-target.ts'
import { useClientLink } from '#lib/use-client-link.ts'
import { useQueuePane } from '#lib/use-queue-pane.ts'
import { useKeptItem } from '#lib/use-selection-in-address.ts'
import { useStays } from '#lib/use-stays.ts'

import {
  blockingText,
  canRerun,
  itemId,
  KIND_ORDER,
  itemTitle,
  KIND_STATUS,
  openInBuild,
  readWorkspaceItemId,
  snoozedText,
  triageQuery,
  useItemImage,
  waitingFor,
  wakesText,
  workspaceItemId,
} from './api.ts'
import { FailedBuild } from './FailedBuild.tsx'
import { Film } from './Film.tsx'
import { useHandledStore } from './handled-store.ts'
import { NothingHere } from './NothingHere.tsx'
import { useTriageActions } from './use-triage-actions.ts'
import { useTriageSections } from './use-triage-sections.ts'

import styles from './NextTriagePage.module.css'

/**
 * Triage of the next design, of a whole workspace or of one project: the drawer is the queue, the
 * page is the item that is selected there, with its history and what to do about it.
 */
export default function NextTriagePage({ workspace, project }: NextTriagePage.Props) {
  const names = useCrumbNames(workspace, project)
  useDocumentTitle('Triage', project ?? workspace)
  const list = useOpenList()
  const { data: session } = authClient.useSession()
  const me = session?.user
  const [find, setFind] = useFindParam()
  const getId = project === undefined ? workspaceItemId : itemId
  const wanted = useKeptItem()
  const [asked, setAsked] = useState<ReadonlySet<TriageKind>>(new Set())
  const { query, settled, sections, walk, loaded, total } = useTriageSections({
    workspace,
    project,
    find: find.trim(),
    asked,
    keep: wanted,
  })

  // The item a link names may not be among the ones that came: it is shown anyway, and a
  // workspace's is looked up in its project's queue.
  const elsewhere =
    project === undefined && query.data && !loaded.some((i) => getId(i) === wanted)
      ? readWorkspaceItemId(wanted)
      : undefined
  const lookup = useQuery({
    ...triageQuery(workspace, elsewhere?.project ?? ''),
    enabled: elsewhere !== undefined,
  })
  const extra = elsewhere && lookup.data?.items.find((i) => itemId(i) === elsewhere.item)
  const items = extra ? withItem(walk, extra) : walk

  const queue = useQueuePane({
    items,
    getId,
    scope: JSON.stringify([workspace, project, find]),
    onOpen: (item) => actions.open(item),
    waitsForChoice: list.phone,
  })
  const { selected, act, leave } = queue
  useLoadAhead(sections, selected, (kind) => setAsked((kinds) => new Set(kinds).add(kind)))
  /** Items dealt with since the page opened (snoozed, dismissed, compared again). */
  const handledIds = useHandledStore((s) => s.handled)
  useEffect(() => () => useHandledStore.getState().reset(), [])
  // One that is back (Undo, or the change couldn't be saved) isn't dealt with.
  const waiting = new Set(loaded.filter((i) => !i.snoozed).map(workspaceItemId))
  const handled = [...handledIds].filter((id) => !waiting.has(id)).length
  const actions = useTriageActions({
    workspace,
    me,
    leave,
    onHandled: useHandledStore((s) => s.addHandled),
  })
  const snoozing = useActionTarget(items, getId)
  useListFirst(list, wanted !== undefined)

  useShortcutHandlers({
    assignMe: () => act(actions.assign),
    snooze: () =>
      act((item) => {
        if (item.snoozed) actions.unsnooze(item)
        else snoozing.openFor(item)
      }),
    dismiss: () => act(actions.dismiss),
  })

  // A list from the cache may be older than the link: gone only once the server has said so.
  const gone =
    queue.awaiting &&
    !find &&
    query.isFetchedAfterMount &&
    !(elsewhere && (lookup.isFetching || lookup.isError))

  const nothing = () => {
    const openList = list.phone ? (
      <Button variant="primary" onClick={list.openList}>
        Open the list
      </Button>
    ) : undefined
    if (queue.awaiting && elsewhere && lookup.isError && !lookup.isFetching)
      return (
        <EmptyState
          icon={<TriageIcon />}
          title="The item couldn't be loaded"
          action={<Button onClick={() => void lookup.refetch()}>Try again</Button>}
        >
          {lookup.error.message}
        </EmptyState>
      )
    if (queue.awaiting && !gone && !find) return <QueueLoading label="Loading the item" />
    if (gone && total > 0)
      return (
        <EmptyState
          icon={<TriageIcon />}
          title="That item is no longer in Triage"
          action={
            openList ?? (
              <Button onClick={() => queue.choose(undefined)}>Go to the first item</Button>
            )
          }
        >
          It was solved or dismissed.
        </EmptyState>
      )
    if (total === 0) {
      // An old answer, or one a refresh couldn't confirm, doesn't get to say that nothing waits.
      if (!settled) return <QueueLoading label="Loading triage" />
      return project === undefined ? (
        <EmptyState icon={<TriageIcon />} title="Triage is clear">
          Flaky screenshots, missing baselines and failed builds land here.
        </EmptyState>
      ) : (
        <NothingHere
          workspace={workspace}
          project={project}
          name={names.project?.name ?? project}
        />
      )
    }
    if (find && walk.length === 0)
      return <NoResults noun="triage item" query={find} onClear={() => setFind('')} />
    return (
      <EmptyState icon={<TriageIcon />} title="Choose an item" action={openList}>
        {walk.length > 0
          ? `${total} ${total === 1 ? 'item waits' : 'items wait'} here.`
          : 'What is left is in a folded group of the list.'}
      </EmptyState>
    )
  }

  return (
    <>
      <PageHeading
        {...(selected
          ? {
              crumbs: [
                {
                  label: 'Triage',
                  link: { to: '/workspaces/$workspace/triage', params: { workspace } },
                },
              ],
            }
          : {})}
        title={selected ? itemTitle(selected) : 'Triage'}
        actions={
          handled > 0 && !list.phone ? (
            <span className={styles.handled} role="status">
              {handled} handled
            </span>
          ) : undefined
        }
      />
      <QueryBoundary<unknown>
        query={query}
        announce="Loading triage"
        notFound={project === undefined ? 'Workspace not found' : 'Project not found'}
        rows={6}
      >
        {() =>
          selected ? (
            <>
              <Actions
                id={getId(selected)}
                workspace={workspace}
                item={selected}
                canAssign={me !== undefined}
                phone={list.phone}
                actions={actions}
                snoozeOpen={snoozing.target === selected}
                onSnoozeOpenChange={(open) =>
                  open ? snoozing.openFor(selected) : snoozing.close()
                }
              />
              <Article
                key={getId(selected)}
                id={getId(selected)}
                workspace={workspace}
                item={selected}
                actions={actions}
              />
            </>
          ) : (
            nothing()
          )
        }
      </QueryBoundary>
    </>
  )
}

const rank = (i: Triage.Item) => (i.snoozed ? KIND_ORDER.length : KIND_ORDER.indexOf(i.kind))

/** The items with one that isn't loaded with them, after the last of its kind. */
function withItem(items: readonly Triage.Item[], extra: Triage.Item): Triage.Item[] {
  const at = items.findLastIndex((i) => rank(i) <= rank(extra)) + 1
  return items.toSpliced(at, 0, extra)
}

/** How many rows before the end of what is loaded the next ones are asked for. */
const AHEAD = 20

/** J goes on past the rows that came: a section's next ones load as the selection nears its end. */
function useLoadAhead(
  sections: readonly useTriageSections.Section[],
  selected: Triage.Item | undefined,
  onAsk: (kind: TriageKind) => void,
) {
  const section = sections.find((s) => selected && s.items.includes(selected))
  const left = section && selected ? section.items.length - section.items.indexOf(selected) : 0
  // After a failure it is the person's turn: "Try again" in the list.
  const near = section?.more !== undefined && !section.more.failed && left <= AHEAD
  const count = section?.items.length
  const canFetch = section?.more?.fetchNextPage !== undefined
  useEffect(() => {
    if (!near || !section?.more || section.more.loading) return
    if (section.more.fetchNextPage) void section.more.fetchNextPage()
    else if (section.id !== 'snoozed') onAsk(section.id)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once for each stretch: not again and again when it fails
  }, [near, count, canFetch, section?.id])
}

/** A phone opens Triage on its list, unless the address names an item. Once: closing it stays closed. */
function useListFirst({ phone, openList }: useOpenList.Result, named: boolean) {
  useEffect(() => {
    if (!phone || named) return undefined
    // After the shell, which closes its sheet as the page changes.
    const frame = requestAnimationFrame(openList)
    return () => cancelAnimationFrame(frame)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- as the page opens, not when an item is chosen
  }, [phone])
}

function Actions({
  id,
  workspace,
  item,
  canAssign,
  phone,
  actions,
  snoozeOpen,
  onSnoozeOpenChange,
}: {
  id: string
  workspace: string
  item: Triage.Item
  canAssign: boolean
  phone: boolean
  actions: useTriageActions.Result
  snoozeOpen: boolean
  onSnoozeOpenChange: (open: boolean) => void
}) {
  const clientLink = useClientLink()
  const now = useNow()
  const open = clientLink(openInBuild(workspace, item.project.slug, item))
  const region =
    item.kind === 'flaky' && item.snapshotName && !phone
      ? clientLink(baselineLink(workspace, item.project.slug, item.snapshotName))
      : undefined
  const assign = (
    <Button
      variant="ghost"
      aria-keyshortcuts="m"
      disabled={!canAssign}
      onClick={() => actions.assign(item)}
    >
      {actions.isMine(item) ? 'Unassign me' : 'Assign to me'}
      <KeyHint>
        <Kbd>M</Kbd>
      </KeyHint>
    </Button>
  )
  return (
    <QueueBar id={id} label="Triage actions">
      <Button href={open.href} onClick={open.onClick}>
        Open in build
        <KeyHint narrow>
          <Kbd>↵</Kbd>
        </KeyHint>
      </Button>
      {canRerun(item) && !phone ? (
        <Button variant="ghost" onClick={() => actions.rerun(item)}>
          Re-run comparison
        </Button>
      ) : null}
      {region ? (
        <Button variant="ghost" href={region.href} onClick={region.onClick}>
          Add an ignore region
        </Button>
      ) : null}
      <QueueBarSpace />
      {item.snoozed && !phone ? <Badge shape="tag">{snoozedText(item, now)}</Badge> : null}
      {phone ? null : assign}
      {item.snoozed ? (
        <Button variant="ghost" aria-keyshortcuts="h" onClick={() => actions.unsnooze(item)}>
          Unsnooze
          <KeyHint>
            <Kbd>H</Kbd>
          </KeyHint>
        </Button>
      ) : (
        <SnoozeMenu
          open={snoozeOpen}
          onOpenChange={onSnoozeOpenChange}
          onSnooze={(choice) => actions.snooze(item, choice)}
          trigger={
            <Button variant="ghost" aria-keyshortcuts="h">
              Snooze
              <KeyHint>
                <Kbd>H</Kbd>
              </KeyHint>
            </Button>
          }
        />
      )}
      <Button variant="ghost" aria-keyshortcuts="d" onClick={() => actions.dismiss(item)}>
        Dismiss
        <KeyHint>
          <Kbd>D</Kbd>
        </KeyHint>
      </Button>
    </QueueBar>
  )
}

function aboutText(item: Triage.Item): string {
  if (item.kind === 'flaky')
    return item.reason
      ? flakyReasonText(item.reason, { detail: true })
      : 'Its image keeps changing.'
  if (item.kind === 'no_baseline')
    return `First seen in build #${item.build.number}. Nothing on ${item.build.branch ?? 'the default branch'} has been approved under this name, so every upload shows it as new.`
  return item.error ?? 'The build failed.'
}

function Article({
  id,
  workspace,
  item,
  actions,
}: {
  id: string
  workspace: string
  item: Triage.Item
  actions: useTriageActions.Result
}) {
  const { phone } = useOpenList()
  return (
    <QueueArticle id={id}>
      <QueueHead
        id={id}
        lead={
          <span className={styles.glyph}>
            <StatusIcon status={KIND_STATUS[item.kind]} size={20} decorative />
          </span>
        }
        title={itemTitle(item)}
      >
        {aboutText(item)}
      </QueueHead>
      {item.kind === 'flaky' && item.history.length > 0 ? (
        <Film workspace={workspace} item={item} />
      ) : null}
      {item.kind === 'no_baseline' || (item.kind === 'flaky' && item.history.length === 0) ? (
        <Only workspace={workspace} item={item} />
      ) : null}
      {item.kind === 'failed' ? (
        <Failed workspace={workspace} item={item} onRerun={() => actions.rerun(item)} />
      ) : null}
      <Facts workspace={workspace} item={item} />
      {phone ? (
        <div>
          <Button onClick={() => actions.assign(item)}>
            {actions.isMine(item) ? 'Unassign me' : 'Assign to me'}
          </Button>
        </div>
      ) : null}
    </QueueArticle>
  )
}

/** The one picture there is. */
function Only({ workspace, item }: { workspace: string; item: Triage.Item }) {
  const stays = useStays()
  const { image, loading, error, retry } = useItemImage(
    workspace,
    item.project.slug,
    stays ? item : undefined,
  )
  const name = item.snapshotName ?? ''
  return (
    <QueuePanel title={name} note={`Build #${item.build.number}`}>
      <div className={styles.only}>
        {image ? (
          <img
            src={fileUrl(image.sha256)}
            alt={`${name} in build #${item.build.number}`}
            {...(image.width && image.height ? { width: image.width, height: image.height } : {})}
          />
        ) : error ? (
          <QueuePartError onRetry={retry}>The screenshot couldn't be loaded.</QueuePartError>
        ) : loading || !stays ? (
          <QueueLoading label="Loading the screenshot" />
        ) : (
          'CirCI no longer has this image.'
        )}
      </div>
    </QueuePanel>
  )
}

function Failed({
  workspace,
  item,
  onRerun,
}: {
  workspace: string
  item: Triage.Item
  onRerun: () => void
}) {
  // Only for the author's name; the rest is the item's.
  const author = useQuery({
    ...buildQuery(workspace, item.project.slug, item.build.number),
    enabled: useStays(),
  }).data?.build.author
  return (
    <FailedBuild
      error={item.error}
      commitSha={item.build.commitSha}
      branch={item.build.branch}
      author={author?.name ?? author?.login}
      canRerun={canRerun(item)}
      onRerun={onRerun}
    />
  )
}

function Facts({ workspace, item }: { workspace: string; item: Triage.Item }) {
  const now = useNow()
  const clientLink = useClientLink()
  const { slug, name } = item.project
  const onTriage = useQuery({ ...triageQuery(workspace, slug), enabled: useStays() }).data?.rotation
    .onTriage
  // What came back is in the filmstrip; runs of one commit that disagree are not.
  const returned = new Set(
    item.reason && item.reason.kind !== 'reruns_disagree'
      ? item.reason.flipFlop.returns.map((r) => r.build)
      : [],
  )
  const evidence = (item.reason ? flakyEvidence(item.reason) : []).filter(
    (e) => item.history.length === 0 || !returned.has(e.build),
  )
  const person = item.assignee
  const wakes = item.snoozed ? wakesText(item, now) : undefined
  return (
    <QueueFacts
      rows={[
        ['Project', name],
        [
          'Assignee',
          person ? (
            <>
              <Avatar
                type="user"
                id={person.id}
                name={person.name}
                image={person.image}
                size={20}
              />
              {person.name}
              {person.auto ? <span className={styles.quiet}>on triage</span> : null}
            </>
          ) : (
            `Nobody${onTriage ? `. ${onTriage.name} is on triage` : ''}`
          ),
        ],
        wakes ? ['Snoozed', wakes] : null,
        ['In triage for', waitingFor(item.build.createdAt, now)],
        ['Blocking', blockingText(item)],
        evidence.length > 0
          ? [
              'Evidence',
              <ul key="evidence" className={styles.evidence}>
                {evidence.map((e) => {
                  const link = clientLink(
                    openInBuild(workspace, slug, { ...item, build: { number: e.build } }),
                  )
                  return (
                    <li key={`${e.build}${e.rest}`}>
                      <a href={link.href} onClick={link.onClick}>
                        #{e.build}
                      </a>
                      {e.rest}
                    </li>
                  )
                })}
              </ul>,
            ]
          : null,
      ]}
    />
  )
}

export namespace NextTriagePage {
  export interface Props {
    workspace: string
    /** One project's queue; the whole workspace's without it. */
    project?: string | undefined
  }
}
