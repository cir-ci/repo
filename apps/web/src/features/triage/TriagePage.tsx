import type { Triage } from '@circi/api'
import { flakyEvidence } from '@circi/core'
import {
  Avatar,
  Badge,
  Button,
  ContextMenu,
  EmptyState,
  ExpandMoreIcon,
  ListGroup,
  ListRow,
  NoResults,
  Pane,
  StatusIcon,
  Text,
  useDesign,
  visuallyHidden,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { type NavigateOptions, useNavigate, useParams, useRouter } from '@tanstack/react-router'
import { type MouseEventHandler, type ReactNode, useEffect, useState } from 'react'

import { fileUrl } from '#features/builds/api/index.ts'
import { useCrumbNames } from '#features/projects/crumb-names.ts'
import { authClient } from '#lib/auth-client.ts'
import { PaneSlot } from '#lib/DetailSheet.tsx'
import { useDocumentTitle } from '#lib/document-title.ts'
import { findIn, useFindParam } from '#lib/find.ts'
import { FindField } from '#lib/FindField.tsx'
import { FlakyWhy } from '#lib/FlakyWhy.tsx'
import { leavesKeyToFocus } from '#lib/list-keys.ts'
import { crumbsFor, PageHeading } from '#lib/PageHeading.tsx'
import { PaneHandle, paneVars } from '#lib/PaneHandle.tsx'
import { QueryBoundary } from '#lib/QueryBoundary.tsx'
import { Age } from '#lib/RelativeTime.tsx'
import {
  copyLinkItem,
  menuEntries,
  openInNewTabItem,
  separator,
  snoozeItems,
} from '#lib/row-menu.ts'
import { useShortcutHandlers } from '#lib/shortcuts.ts'
import type { SnoozeChoice } from '#lib/snooze.ts'
import { SnoozeMenu } from '#lib/SnoozeMenu.tsx'
import { usePaneWidth } from '#lib/stores/pane-store.ts'
import { useActionTarget } from '#lib/use-action-target.ts'
import { useClientLink } from '#lib/use-client-link.ts'
import { usePhone } from '#lib/use-phone.ts'
import { useSelectFromParam } from '#lib/use-select-from-param.ts'
import { useSelectableList } from '#lib/use-selectable-list.ts'
import { useOpening, useSelectionInAddress } from '#lib/use-selection-in-address.ts'

import {
  blockingText,
  changedText,
  flatten,
  groupItems,
  itemId,
  itemName,
  itemSubtitle,
  itemTitle,
  KIND_LABEL,
  refOf,
  rotationText,
  snoozedItems,
  snoozedText,
  triageQuery,
  useAssignTriage,
  useDismissTriage,
  useItemImage,
  canRerun,
  useRerunTriage,
  useSnoozeTriage,
  useUnsnoozeTriage,
  waitingFor,
  wakesText,
} from './api.ts'
import { NothingHere } from './NothingHere.tsx'
import { ROUTE } from './routes.ts'

import listStyles from '#lib/ListPage.module.css'
import styles from './TriagePage.module.css'

/** The build page, with the item's screenshot selected (`?shot=`) when it has one. */
export const openInBuild = (
  workspace: string,
  project: string,
  item: { build: { number: number }; snapshotName: string | null },
): NavigateOptions => ({
  to: '/$workspace/$project/builds/$number',
  params: { workspace, project, number: String(item.build.number) },
  ...(item.snapshotName ? { search: { shot: item.snapshotName } } : {}),
})

export function TriagePage() {
  const { workspace, project } = useParams({ from: ROUTE })
  const names = useCrumbNames(workspace, project)
  const next = useDesign() === 'next'
  useDocumentTitle('Triage', project)
  const navigate = useNavigate()
  const router = useRouter()
  const clientLink = useClientLink()
  const paneWidth = usePaneWidth('triage-pane')
  const query = useQuery(triageQuery(workspace, project))
  const { data } = query
  const { data: session } = authClient.useSession()
  const me = session?.user

  // On a phone the selected item opens as a sheet over the list (the one tapped).
  const phone = usePhone()
  const [sheetFor, setSheetFor] = useState<string | undefined>(undefined)
  /** Items dealt with since the page opened (snoozed, dismissed, compared again). */
  const [handled, setHandled] = useState(0)

  const assign = useAssignTriage(workspace, project)
  const snooze = useSnoozeTriage(workspace, project)
  const unsnooze = useUnsnoozeTriage(workspace, project)
  const dismiss = useDismissTriage(workspace, project)
  const rerun = useRerunTriage(workspace, project)

  const [find, setFind] = useFindParam()
  const awake = groupItems(data?.items ?? [])
  const total = flatten(awake)
  const groups = groupItems(findIn(total, find, triageFields))
  const awakeRows = flatten(groups)
  // Snoozed items sit in their own group after the queue, closed until opened. J / K walk the
  // queue, and the snoozed rows too while the group is open (they are on screen then).
  const snoozedAll = snoozedItems(data?.items ?? [])
  const snoozedRows = findIn(snoozedAll, find, triageFields)
  const [snoozedOpen, setSnoozedOpen] = useState(false)
  const [now] = useState(() => Date.now())
  const items = snoozedOpen ? [...awakeRows, ...snoozedRows] : awakeRows
  const list = useSelectableList({
    items,
    getId: itemId,
    peekable: false,
    startsEmpty: next,
    scope: JSON.stringify([workspace, project, find, snoozedOpen]),
  })
  const { choose, act, leave, listRef, rowProps } = list
  const linked = useSelectFromParam(choose)
  // A link (`?item=`) to a snoozed item opens the group; one to an item that isn't here selects
  // nothing, rather than whatever comes first, until it comes or another row is chosen.
  const linkedSnoozed = linked !== undefined && snoozedAll.some((i) => itemId(i) === linked)
  const [openedFor, setOpenedFor] = useState<string>()
  if (linkedSnoozed && openedFor !== linked) {
    setOpenedFor(linked)
    setSnoozedOpen(true)
  }
  const selected = list.missing ? undefined : list.selected
  useSelectionInAddress(selected && itemId(selected))
  useOpening('triage', selected, itemId, (item) => setSheetFor(itemId(item)))
  // The list from the cache may be older than the link: gone only once the server has said so.
  const linkGone = list.missing && query.isFetchedAfterMount
  const snoozing = useActionTarget(items, itemId)
  const { image, loading: imageLoading } = useItemImage(workspace, project, selected)

  // Each change acts at once and its toast offers Undo (the server takes it back). One that takes
  // the item out of the queue selects its neighbour in the same step.
  const handle = (item: Triage.Item, change: () => Promise<boolean>) => {
    leave(item)
    void change().then((made) => {
      if (made) setHandled((n) => n + 1)
    })
  }
  const doSnooze = (item: Triage.Item, choice: SnoozeChoice) =>
    handle(item, () => snooze.run({ ref: item, choice }))
  // Waking an item keeps it selected: it moves from the Snoozed group into the queue.
  const doUnsnooze = (item: Triage.Item) => void unsnooze.run({ ref: item })
  const doDismiss = (item: Triage.Item) => handle(item, () => dismiss.run({ ref: item }))
  const doRerun = (item: Triage.Item) =>
    handle(item, () => rerun.run({ ref: refOf(item), number: item.build.number }))
  const doAssign = (item: Triage.Item) => {
    if (!me) return
    const mine = item.assignee?.id === me.id
    void assign.run({
      ref: item,
      assignee: mine ? null : { id: me.id, name: me.name, image: me.image ?? null, auto: false },
    })
  }
  const open = (item: Triage.Item) => void navigate(openInBuild(workspace, project, item))

  /** A row's right-click menu: what the pane's buttons and the keys do, for that item. */
  const rowMenu = (item: Triage.Item) => {
    const href = router.buildLocation(openInBuild(workspace, project, item)).href
    const mine = me !== undefined && item.assignee?.id === me.id
    return menuEntries([
      { label: 'Open in build', onSelect: () => open(item) },
      openInNewTabItem(href),
      copyLinkItem(href),
      separator,
      canRerun(item) && { label: 'Re-run comparison', onSelect: () => doRerun(item) },
      me
        ? {
            label: mine ? 'Unassign me' : 'Assign to me',
            onSelect: () => doAssign(item),
          }
        : null,
      ...(item.snoozed
        ? [{ label: 'Unsnooze', onSelect: () => doUnsnooze(item) }]
        : snoozeItems(true, (choice) => doSnooze(item, choice))),
      { label: 'Dismiss', onSelect: () => doDismiss(item) },
    ])
  }

  const empty = selected === undefined
  useShortcutHandlers({
    // Enter on a row opens the item in its build; on a button or link elsewhere it keeps its meaning.
    open: (_action, event) => {
      const inRow = event.target instanceof Element && event.target.closest('[data-row-id]')
      if ((!inRow && leavesKeyToFocus(event)) || empty) return false
      act(open)
      return undefined
    },
    assignMe: () => act(doAssign),
    snooze: () =>
      act((item) => {
        if (item.snoozed) doUnsnooze(item)
        else snoozing.openFor(item)
      }),
    dismiss: () => act(doDismiss),
  })

  const renderRow = (item: Triage.Item) => (
    <li key={itemId(item)} {...rowProps(itemId(item))} onDoubleClick={() => open(item)}>
      <ContextMenu items={rowMenu(item)}>
        <ListRow
          density="two-line"
          selected={itemId(item) === (selected ? itemId(selected) : '')}
          onClick={() => {
            choose(itemId(item))
            setSheetFor(itemId(item))
          }}
          // Enter, a double click and the menu open the build; the preview in the pane says so once.
          title={<span aria-hidden="true">{itemTitle(item)}</span>}
          subtitle={
            <span aria-hidden="true">
              {item.snoozed
                ? `${snoozedText(item, now)} · ${itemSubtitle(item)}`
                : itemSubtitle(item)}
            </span>
          }
          trailing={
            <>
              {item.assignee ? (
                <Avatar
                  type="user"
                  id={item.assignee.id}
                  name={item.assignee.name}
                  image={item.assignee.image}
                  size={20}
                />
              ) : (
                <span className={styles.unassigned} role="img" aria-label="Unassigned" />
              )}
              <span className={styles.age} aria-hidden="true">
                <Age iso={item.build.createdAt} />
              </span>
            </>
          }
        >
          <span style={visuallyHidden}>{`${itemName(item)}. `}</span>
        </ListRow>
      </ContextMenu>
    </li>
  )

  const failed = [assign, snooze, unsnooze, dismiss, rerun].find((m) => m.error)?.error
  const chip = data ? rotationText(data.rotation, session?.user.id) : undefined

  return (
    <>
      <PageHeading
        crumbs={crumbsFor(names)}
        title="Triage"
        after={
          data && total.length > 0 ? (
            <Text variant="small" tone="tertiary" role="status">
              {awakeRows.length}
              {handled > 0 ? ` · ${handled} handled` : ''}
            </Text>
          ) : null
        }
        find={
          <FindField
            noun="triage items"
            value={find}
            onChange={setFind}
            disabled={!data || total.length === 0}
          />
        }
        actions={
          data && chip && data.rotation.onTriage ? (
            <Badge shape="tag" aria-label={chip}>
              <span className={styles.chip}>
                <Avatar type="user" {...data.rotation.onTriage} size={16} />
                <span className={styles.chipLabel}>{chip}</span>
              </span>
            </Badge>
          ) : undefined
        }
      />
      <div className={listStyles['page']}>
        <div className={listStyles['body']}>
          <QueryBoundary
            query={query}
            announce="Loading triage"
            notFound="Project not found"
            rows={4}
          >
            {() =>
              total.length === 0 && snoozedAll.length === 0 ? (
                <div className={styles.empty}>
                  {next ? (
                    <NothingHere
                      workspace={workspace}
                      project={project}
                      name={names.project?.name ?? project}
                    />
                  ) : (
                    <EmptyState tone="success" title="Triage is clear">
                      Flaky screenshots, missing baselines and failed builds on the default branch
                      appear here.
                    </EmptyState>
                  )}
                </div>
              ) : awakeRows.length + snoozedRows.length === 0 ? (
                <div className={styles.empty}>
                  <NoResults noun="triage item" query={find} onClear={() => setFind('')} />
                </div>
              ) : (
                <>
                  {failed ? (
                    <Text tone="failed" role="alert">
                      {failed.message}
                    </Text>
                  ) : null}
                  {linkGone ? (
                    <Text role="status" tone="secondary">
                      That item is no longer in Triage.
                    </Text>
                  ) : null}
                  <div
                    className={listStyles['split']}
                    style={paneVars({ '--circi-pane-width': ['triage-pane', paneWidth] })}
                  >
                    <div className={styles.groups} id="triage-groups" ref={listRef}>
                      {groups.map((group) => (
                        <section key={group.kind} aria-labelledby={`triage-${group.kind}`}>
                          <ListGroup
                            id={`triage-${group.kind}`}
                            glyph={<StatusIcon status={GLYPH[group.kind]} decorative />}
                            label={group.label}
                            count={group.items.length}
                            countLabel={`${group.items.length} ${group.items.length === 1 ? 'item' : 'items'}`}
                          />
                          <ul
                            aria-label={`${group.label}, ${group.items.length} ${group.items.length === 1 ? 'item' : 'items'}`}
                            className={listStyles['list']}
                          >
                            {group.items.map((item) => renderRow(item))}
                          </ul>
                        </section>
                      ))}
                      {snoozedAll.length > 0 ? (
                        <section aria-labelledby="triage-snoozed">
                          <ListGroup
                            id="triage-snoozed"
                            label="Snoozed"
                            count={snoozedRows.length}
                            countLabel={`${snoozedRows.length} ${snoozedRows.length === 1 ? 'item' : 'items'}`}
                            expanded={snoozedOpen}
                            onExpandedChange={setSnoozedOpen}
                          >
                            <ul
                              aria-label={`Snoozed, ${snoozedRows.length} ${snoozedRows.length === 1 ? 'item' : 'items'}`}
                              className={listStyles['list']}
                            >
                              {snoozedRows.map((item) => renderRow(item))}
                            </ul>
                          </ListGroup>
                        </section>
                      ) : null}
                    </div>
                    {selected ? (
                      <PaneSlot
                        phone={phone}
                        open={sheetFor === itemId(selected)}
                        onClose={() => setSheetFor(undefined)}
                        label="Details"
                        handle={
                          <PaneHandle
                            pane="triage-pane"
                            edge="start"
                            cssVar="--circi-pane-width"
                            at="calc(100% - var(--circi-pane-width) - 6px)"
                          />
                        }
                      >
                        <Pane
                          // One per item: a focused button goes with it, and so does an open menu.
                          key={itemId(selected)}
                          label="Details"
                          context={KIND_LABEL[selected.kind]}
                          width="resizable"
                          bare={phone}
                          actions={
                            <>
                              {canRerun(selected) ? (
                                <Button variant="primary" onClick={() => doRerun(selected)}>
                                  Re-run comparison
                                </Button>
                              ) : null}
                              <Button
                                aria-keyshortcuts="m"
                                disabled={!me}
                                onClick={() => doAssign(selected)}
                              >
                                {selected.assignee && selected.assignee.id === me?.id
                                  ? 'Unassign me'
                                  : 'Assign to me'}
                              </Button>
                              {selected.snoozed ? (
                                <Button aria-keyshortcuts="h" onClick={() => doUnsnooze(selected)}>
                                  Unsnooze
                                </Button>
                              ) : (
                                <SnoozeMenu
                                  open={snoozing.target === selected}
                                  onOpenChange={(opened) =>
                                    opened ? snoozing.openFor(selected) : snoozing.close()
                                  }
                                  onSnooze={(choice) => doSnooze(selected, choice)}
                                  trigger={
                                    <Button variant="ghost" aria-keyshortcuts="h">
                                      Snooze
                                      <ExpandMoreIcon size={12} aria-hidden="true" />
                                    </Button>
                                  }
                                />
                              )}
                              <Button
                                variant="ghost"
                                aria-keyshortcuts="d"
                                onClick={() => doDismiss(selected)}
                              >
                                Dismiss
                              </Button>
                            </>
                          }
                        >
                          <div className={styles.paneBody}>
                            <h3 className={styles.paneTitle}>{itemTitle(selected)}</h3>
                            {selected.kind === 'flaky' ? (
                              <>
                                {selected.reason ? (
                                  <Section label="Why it's flaky">
                                    <FlakyWhy
                                      reason={selected.reason}
                                      name={selected.snapshotName ?? undefined}
                                      linkOf={(number) =>
                                        clientLink(
                                          openInBuild(workspace, project, {
                                            snapshotName: selected.snapshotName,
                                            build: { number },
                                          }),
                                        )
                                      }
                                    />
                                  </Section>
                                ) : null}
                                <Film
                                  item={selected}
                                  linkOf={(number) =>
                                    clientLink(
                                      openInBuild(workspace, project, {
                                        snapshotName: selected.snapshotName,
                                        build: { number },
                                      }),
                                    )
                                  }
                                />
                                <Section label="Where it changes">
                                  <Preview
                                    name={selected.snapshotName ?? ''}
                                    number={selected.build.number}
                                    sha256={image?.sha256}
                                    loading={imageLoading}
                                    link={clientLink(openInBuild(workspace, project, selected))}
                                  />
                                </Section>
                              </>
                            ) : null}
                            {selected.kind === 'no_baseline' ? (
                              <div className={styles.pair}>
                                <Section label="Baseline on main">
                                  <div className={styles.none}>None yet</div>
                                </Section>
                                <Section label={`First seen in #${selected.build.number}`}>
                                  <Preview
                                    name={selected.snapshotName ?? ''}
                                    number={selected.build.number}
                                    sha256={image?.sha256}
                                    loading={imageLoading}
                                    link={clientLink(openInBuild(workspace, project, selected))}
                                  />
                                </Section>
                              </div>
                            ) : null}
                            {selected.kind === 'failed' && selected.error ? (
                              <pre className={styles.log}>{selected.error}</pre>
                            ) : null}
                            <dl className={styles.facts}>
                              <dt>Assignee</dt>
                              <dd>
                                {selected.assignee ? (
                                  <span className={styles.person}>
                                    <Avatar
                                      type="user"
                                      id={selected.assignee.id}
                                      name={selected.assignee.name}
                                      image={selected.assignee.image}
                                      size={20}
                                    />
                                    {selected.assignee.name}
                                    {selected.assignee.auto ? (
                                      <Text tone="tertiary">· on triage</Text>
                                    ) : null}
                                  </span>
                                ) : (
                                  <Text tone="tertiary">
                                    Unassigned
                                    {data?.rotation.onTriage
                                      ? ` · ${data.rotation.onTriage.name} is on triage`
                                      : ''}
                                  </Text>
                                )}
                              </dd>
                              {selected.snoozed && wakesText(selected, now) ? (
                                <>
                                  <dt>Snoozed</dt>
                                  <dd>{wakesText(selected, now)}</dd>
                                </>
                              ) : null}
                              <dt>In triage for</dt>
                              <dd>
                                <Waiting iso={selected.build.createdAt} />
                              </dd>
                              <dt>Blocking</dt>
                              <dd>
                                <Text tone="secondary">{blockingText(selected)}</Text>
                              </dd>
                            </dl>
                          </div>
                        </Pane>
                      </PaneSlot>
                    ) : null}
                  </div>
                </>
              )
            }
          </QueryBoundary>
        </div>
      </div>
    </>
  )
}

/** What a find text is looked for in: the screenshot, the build, its branch and commit, the kind and the assignee. */
const triageFields = (item: Triage.Item) => [
  item.snapshotName,
  `Build #${item.build.number}`,
  `#${item.build.number}`,
  item.build.branch,
  item.build.commitSha,
  KIND_LABEL[item.kind],
  item.assignee?.name,
]

// No baseline has its own muted glyph (nothing to compare yet, not a change); flaky and failed carry their state colour.
const GLYPH = { flaky: 'flaky', no_baseline: 'no-baseline', failed: 'failed' } as const

/** "3 days", refreshed every minute. */
function Waiting({ iso }: { iso: string }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  return <>{waitingFor(iso, now)}</>
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.section}>
      <span className={styles.sectionLabel}>{label}</span>
      {children}
    </div>
  )
}

/**
 * The screenshot at a size you can judge it by, as a link to the same place in the build, with a
 * pill that says so (the outline on hover is the pointer's cue).
 */
function Preview({
  name,
  number,
  sha256,
  loading,
  link,
}: {
  name: string
  number: number
  sha256: string | undefined
  loading: boolean
  link: { href: string; onClick: MouseEventHandler<HTMLElement> }
}) {
  if (!sha256) {
    return loading ? (
      <Text variant="small" tone="secondary">
        Loading the screenshot
      </Text>
    ) : null
  }
  return (
    <a
      className={styles.preview}
      href={link.href}
      onClick={link.onClick}
      aria-label={`Open in build #${number}: ${name}`}
    >
      <span className={styles.previewImage}>
        <img src={fileUrl(sha256)} alt="" />
      </span>
      <span className={styles.pill} aria-hidden="true">
        Open in build ↗
      </span>
    </a>
  )
}

/** The last builds on the default branch as cells: orchid (the flaky colour) with a tilde where the screenshot changed. */
function Film({
  item,
  linkOf,
}: {
  item: Triage.Item
  linkOf: (number: number) => { href: string; onClick: MouseEventHandler<HTMLElement> }
}) {
  if (item.history.length === 0) return null
  const returned = new Set(item.reason ? flakyEvidence(item.reason).map((e) => e.build) : [])
  return (
    <Section label={`Last ${item.history.length} commits on main`}>
      <ol aria-label={changedText(item.history)} className={styles.film}>
        {item.history.map((h) => {
          const link = linkOf(h.number)
          return (
            <li key={h.number}>
              <a
                className={styles.cell}
                data-changed={h.changed ? '' : undefined}
                data-evidence={returned.has(h.number) ? '' : undefined}
                href={link.href}
                onClick={link.onClick}
                title={h.changed ? 'Changed in this build' : 'Same'}
                aria-label={`Open ${item.snapshotName ?? ''} in build #${h.number}, ${h.changed ? 'changed' : 'same'}${returned.has(h.number) ? ', part of why it is flaky' : ''}`}
              >
                <b>{h.changed ? '~' : ''}</b>
                <span>#{h.number}</span>
              </a>
            </li>
          )
        })}
      </ol>
      {/* The tilde is a mark, not a word: say it here (a title tooltip is no help on a phone). */}
      <Text as="p" variant="small" tone="tertiary">
        ~ changed in that build
      </Text>
    </Section>
  )
}
