import {
  Button,
  CloseIcon,
  CommandBlock,
  ConstructionIcon,
  ContextMenu,
  EmptyState,
  ExpandMoreIcon,
  ChevronRightIcon,
  IconButton,
  NoFilterResults,
  NoResults,
  PaneTabs,
  Skeleton,
  Text,
  useAnnounce,
  visuallyHidden,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from 'react'

import { useShellSize } from '#app/next/use-drawer.ts'
import {
  type BuildFilters,
  hasFilters,
  parseFilters,
} from '#features/builds/list/builds-filters.ts'
import { BuildsFind } from '#features/builds/list/BuildsFind.tsx'
import { useLoadingAnnouncement } from '#features/builds/list/loading.ts'
import {
  type BuildRow,
  countText,
  useBuildActions,
} from '#features/builds/list/use-build-actions.tsx'
import { viewsQuery, viewWithFilters } from '#features/views/api.ts'
import { ErrorState } from '#lib/ErrorState.tsx'
import { keepsData, RefreshNotice } from '#lib/RefreshNotice.tsx'
import { isEditable, useShortcutHandlers } from '#lib/shortcuts.ts'
import { useListPlaceStore } from '#lib/stores/list-place-store.ts'
import { useListStore } from '#lib/stores/list-store.ts'
import { useNextDisplayStore } from '#lib/stores/next-display-store.ts'
import { copiedToast } from '#lib/toast.ts'
import { isPlainClick } from '#lib/use-client-link.ts'
import { useFocusKept } from '#lib/use-focus-kept.ts'
import { useSelectableList } from '#lib/use-selectable-list.ts'
import { useStable } from '#lib/use-stable.ts'

import { BuildListRow } from './BuildListRow.tsx'
import { BuildPeek } from './BuildPeek.tsx'
import { isState, StateGlyph } from './FilterPicker.tsx'
import { type Placed, placeSections, rowsInView, totalHeight, wantedIn } from './layout.ts'
import { FilterTokens, ListControls, type OpenControl } from './ListControls.tsx'
import { useBuildPages } from './pages.ts'
import { useListView } from './use-list-view.ts'

import styles from './NextBuildsList.module.css'

const HEADER = 32
const ROW = 44
/** Two lines on a phone. */
const PHONE_ROW = 60

/**
 * The next design's list of builds: a project's, or a saved view's (of a project or the whole
 * workspace). Groups with the server's counts, filters as tokens, display options, a peek beside the
 * list, and a bar for the ticked builds. Only the rows near the window are drawn, and a group loads
 * page by page as it comes into view, so a list of thousands scrolls like one of ten.
 */
export function NextBuildsList({
  workspace,
  project,
  filters,
  onFiltersChange,
  before,
  canSave = true,
  renderTabs,
  renderNotices,
}: NextBuildsList.Props) {
  const router = useRouter()
  const announce = useAnnounce()
  const scoped = project !== undefined
  const display = useNextDisplayStore((s) => s.display)
  const rowHeight = useShellSize() === 'phone' ? PHONE_ROW : ROW
  const pages = useBuildPages({
    workspace,
    project,
    filters,
    before,
    groupBy: display.groupBy,
    order: display.order,
  })
  const { total, scope, stale, error, loadMore } = pages
  const place = useListPlaceStore((s) => s.places[scope])
  const keepPlace = useListPlaceStore((s) => s.keep)
  const [folded, setFolded] = useState<ReadonlySet<string>>(place?.folded ?? new Set())
  const [open, setOpen] = useState<OpenControl>()
  const sections = (pages.sections ?? []).map((s) =>
    Object.assign({ folded: s.label !== '' && folded.has(s.key) }, s),
  )
  const placed = placeSections(sections, { header: HEADER, row: rowHeight })
  const flat = sections.flatMap((s) => (s.folded ? [] : s.builds))
  const all = sections.flatMap((s) => s.builds)

  const checked = useListStore((s) => s.checked)
  const clearChecked = useListStore((s) => s.clearChecked)
  const linkTo = (b: BuildRow) => ({
    to: '/$workspace/$project/builds/$number' as const,
    params: { workspace, project: b.project?.slug ?? project ?? '', number: String(b.number) },
  })
  const openBuild = (b: BuildRow) => {
    keepPlace(scope, { selected: b.id })
    void router.navigate(linkTo(b))
  }
  const actions = useBuildActions({
    workspace,
    project,
    filters,
    onFiltersChange,
    builds: all,
    onOpen: openBuild,
  })
  const views = useQuery({ ...viewsQuery(workspace), enabled: canSave })

  const list = useSelectableList({
    items: flat,
    getId: (b) => b.id,
    groups: sections.some((s) => s.label !== '')
      ? sections.map((s) => ({ id: s.key, items: s.builds, collapsed: s.folded }))
      : undefined,
    onOpen: openBuild,
    // The previous rows stay while the next ones load.
    scope: stale ? undefined : scope,
  })
  // Back from a build: the row it was opened from is the selected one again.
  const [back, setBack] = useState(place?.selected)
  const found = back !== undefined && flat.some((b) => b.id === back)
  const chooseBack = useStable((id: string) => {
    list.choose(id)
    setBack(undefined)
  })
  useEffect(() => {
    if (found) chooseBack(back)
  }, [found, back, chooseBack])
  const selectedId = list.selected?.id
  useEffect(() => {
    if (back === undefined && selectedId !== undefined) keepPlace(scope, { selected: selectedId })
  }, [back, selectedId, scope, keepPlace])
  const { selected: cursor, act, peek, togglePeek, choose, listRef } = list

  const say = (b: BuildRow, on: boolean) => {
    const now = useListStore.getState().checked
    const count = all.filter((other) => now.has(other.id)).length
    announce(`${on ? 'Selected' : 'Deselected'} build ${b.number}, ${count} selected`)
  }
  const check = (b: BuildRow) => say(b, useListStore.getState().toggleChecked(b.id))
  useShortcutHandlers({
    select: () => {
      if (scoped) act(check)
    },
    filter: () => setOpen('add'),
    display: () => setOpen('display'),
    requestReview: () => {
      if (!scoped) return
      if (actions.chosen.length > 0) actions.askReview(actions.chosen)
      else act((b) => actions.askReview([b]))
    },
  })
  useEscape(peek ? togglePeek : checked.size > 0 ? clearChecked : undefined)

  const root = useRef<HTMLDivElement>(null)
  const { view, keepInView } = useListView(root, { placed, row: rowHeight, scope, stale })
  const wanted = stale ? [] : wantedIn(placed, view, rowHeight)
  // With the number of builds: a page that arrived may leave room for the next one.
  const wantedKey = wanted.length === 0 ? '' : JSON.stringify([all.length, wanted])
  const load = useStable(loadMore)
  useEffect(() => {
    if (wantedKey === '') return
    const [, sectionKeys]: [number, string[]] = JSON.parse(wantedKey)
    load(sectionKeys)
  }, [wantedKey, load])

  const drawn = placed.flatMap((p) => {
    const [from, to] = rowsInView(p, view, rowHeight)
    return p.section.folded ? [] : p.section.builds.slice(from, to).map((b) => b.id)
  })
  const drawnKey = drawn.join()
  const showNear = useStable(pages.showNear)
  useEffect(() => showNear(new Set(drawnKey.split(','))), [drawnKey, showNear])

  const fold = (p: Placed) => {
    const next = new Set(folded)
    if (!next.delete(p.section.key)) {
      next.add(p.section.key)
      keepInView(p.top)
    }
    setFolded(next)
    keepPlace(scope, { folded: next })
  }

  useFocusKept(() => {
    const row = root.current?.querySelector<HTMLElement>('[data-current] a')
    return row ?? document.querySelector<HTMLElement>('[data-filter-button]')
  })

  const filtered = hasFilters(filters)
  const loading = pages.sections === undefined && !error
  useLoadingAnnouncement(loading, 'Loading builds')
  const empty = pages.sections !== undefined && sections.length === 0
  const failed = error && !keepsData(error, pages.sections !== undefined)

  // Rows are memoized: their callbacks stay the same.
  const onOpen = useStable((b: BuildRow, event: MouseEvent<HTMLElement>) => {
    if (!isPlainClick(event)) return
    event.preventDefault()
    openBuild(b)
  })
  const onCheck = useStable((b: BuildRow) => {
    choose(b.id)
    check(b)
  })

  return (
    <>
      <PaneTabs>
        {renderTabs(total)}
        <span className={styles.grow} />
        <span className={styles.find}>
          <BuildsFind
            filters={filters}
            onFiltersChange={onFiltersChange}
            disabled={loading || (empty && !filtered)}
          />
        </span>
        <ListControls
          workspace={workspace}
          project={project}
          filters={filters}
          onChange={(next) => {
            setOpen(undefined)
            onFiltersChange(next)
          }}
          open={open}
          onOpen={setOpen}
        />
        <FilterTokens
          workspace={workspace}
          project={project}
          filters={filters}
          onChange={(next) => {
            setOpen(undefined)
            onFiltersChange(next)
          }}
          open={open}
          onOpen={setOpen}
          onSaveView={canSave ? actions.saveView : undefined}
          savedAs={viewWithFilters(views.data?.views, project, filters)?.name}
          older={before}
          onNewest={() => onFiltersChange(filters)}
        />
      </PaneTabs>
      {renderNotices?.(pages.surrounds)}
      {error && !failed ? <RefreshNotice onRetry={pages.refetch} /> : null}
      {failed ? (
        <ErrorState
          error={error}
          onRetry={pages.refetch}
          notFound={scoped ? "This project doesn't exist" : "This workspace doesn't exist"}
        />
      ) : loading ? (
        <ListLoading row={rowHeight} />
      ) : empty ? (
        <NoBuilds
          workspace={workspace}
          project={project}
          filters={filters}
          onClear={() => onFiltersChange({})}
        />
      ) : (
        <div
          ref={root}
          className={styles.list}
          style={{ height: totalHeight(placed) }}
          aria-busy={stale}
          data-selecting={checked.size > 0 ? '' : undefined}
        >
          <div ref={listRef}>
            {placed.map((p) => (
              <SectionRows
                key={p.section.key}
                placed={p}
                onFold={() => fold(p)}
                range={rowsInView(p, view, rowHeight)}
                keep={cursor?.id}
                row={rowHeight}
                groupBy={display.groupBy}
              >
                {(b) => {
                  const { href } = router.buildLocation(linkTo(b))
                  return (
                    <ContextMenu items={actions.rowMenu(b, href)}>
                      <BuildListRow
                        build={b}
                        show={display.show}
                        selected={b.id === cursor?.id}
                        checked={checked.has(b.id)}
                        selectable={scoped}
                        href={href}
                        onOpen={onOpen}
                        onCheck={onCheck}
                      />
                    </ContextMenu>
                  )
                }}
              </SectionRows>
            ))}
          </div>
        </div>
      )}
      {pages.unlisted > 0 && !failed && !loading ? (
        <p className={styles.unlisted}>
          {countText(pages.unlisted)} in smaller groups. Filter the list, or group it by status, to
          see them.
        </p>
      ) : null}
      {actions.chosen.length > 0 ? (
        <div role="region" aria-label="Bulk actions" className={styles.bulk}>
          <span className={styles.chosen}>{actions.chosen.length} selected</span>
          {actions.undecidable > 0 ? (
            <Text variant="small" tone="secondary">
              {actions.undecidable} can't be reviewed
            </Text>
          ) : null}
          <Button aria-keyshortcuts="shift+r" onClick={() => actions.askReview(actions.chosen)}>
            Request review
          </Button>
          <Button
            disabled={actions.undecidable === actions.chosen.length}
            onClick={() => actions.askReject(actions.chosen)}
          >
            Reject
          </Button>
          <Button
            variant="primary"
            disabled={actions.undecidable === actions.chosen.length}
            onClick={() => actions.approve(actions.chosen)}
          >
            Approve
          </Button>
          <IconButton label="Clear selection" onClick={clearChecked}>
            <CloseIcon size={14} />
          </IconButton>
          {actions.failed ? (
            <Text tone="failed" variant="small" role="alert">
              {actions.failed.message}
            </Text>
          ) : null}
        </div>
      ) : null}
      {peek && cursor ? (
        <BuildPeek
          workspace={workspace}
          project={cursor.project?.slug ?? project ?? ''}
          build={cursor}
          onApprove={scoped ? (b) => actions.approve([b]) : undefined}
          onClose={togglePeek}
        />
      ) : null}
      {actions.dialogs}
    </>
  )
}

export namespace NextBuildsList {
  export interface Props {
    workspace: string
    /** Absent for the builds of every project of the workspace. */
    project?: string | undefined
    filters: BuildFilters
    onFiltersChange: (filters: BuildFilters) => void
    /** Only builds older than this number (an old link). */
    before?: number | undefined
    /** Offer "Save view" (not on a saved view's own page). */
    canSave?: boolean
    /** What starts the row under the header, given how many builds the filters match. */
    renderTabs: (total: number | undefined) => ReactNode
    /** Above the list, given what its builds come with, once known. */
    renderNotices?: (surrounds: useBuildPages.Result['surrounds']) => ReactNode
  }
}

/** A group: its header, which stays in sight while its rows scroll, and the rows near the window. */
function SectionRows({
  placed: p,
  range,
  keep,
  row,
  groupBy,
  onFold,
  children,
}: SectionRows.Props) {
  const { section, rowsTop, top, height, waiting } = p
  const id = `builds-${section.key}`
  const [from, to] = range
  const indexes = section.builds.slice(from, to).map((_, i) => from + i)
  // The selected row and its neighbors are always drawn: J and K move the focus to them.
  const at = section.folded ? -1 : section.builds.findIndex((b) => b.id === keep)
  for (const i of at < 0 ? [] : [at - 1, at, at + 1]) {
    if (i >= 0 && i < section.builds.length && (i < from || i >= to)) indexes.push(i)
  }
  indexes.sort((a, b) => a - b)
  return (
    <section
      className={styles.section}
      style={{ top, height }}
      aria-labelledby={section.label ? id : undefined}
      data-group-id={section.key}
    >
      {section.label ? (
        <h2 className={styles.header} id={id}>
          <button type="button" aria-expanded={!section.folded} onClick={onFold}>
            {groupBy === 'status' && isState(section.key) ? (
              <StateGlyph state={section.key} />
            ) : null}
            <span className={styles.label}>{section.label}</span>
            <span className={styles.count}>
              {section.count}
              <span style={visuallyHidden}> {section.count === 1 ? 'build' : 'builds'}</span>
            </span>
            {section.folded ? <ChevronRightIcon size={12} /> : <ExpandMoreIcon size={12} />}
          </button>
        </h2>
      ) : null}
      {section.folded ? null : (
        <ul aria-label={section.label || 'Builds'} className={styles.rows}>
          {indexes.map((i) => {
            const b = section.builds[i]
            return b ? (
              <li
                key={b.id}
                className={styles.row}
                style={{ top: rowsTop - top + i * row, height: row }}
                data-row-id={b.id}
                aria-setsize={section.count}
                aria-posinset={i + 1}
              >
                {children(b)}
              </li>
            ) : null
          })}
        </ul>
      )}
      {waiting > 0 ? (
        <div
          className={styles.waiting}
          aria-hidden="true"
          style={{ top: rowsTop - top + section.builds.length * row, height: waiting * row }}
        >
          <SkeletonRows many={Math.min(waiting, 12)} row={row} />
        </div>
      ) : null}
    </section>
  )
}

namespace SectionRows {
  export interface Props {
    placed: Placed
    /** The rows in view, `[from, to)`. */
    range: readonly [number, number]
    /** The selected build. */
    keep: string | undefined
    row: number
    groupBy: string
    onFold: () => void
    children: (build: BuildRow) => ReactNode
  }
}

const WIDTHS = [150, 210, 180, 250, 165, 225]

function SkeletonRows({ many, row }: { many: number; row: number }) {
  return Array.from({ length: many }, (_, i) => (
    // Placeholders have nothing but their place.
    // oxlint-disable-next-line react/no-array-index-key
    <div key={i} className={styles.skeleton} style={{ height: row }}>
      <Skeleton width={14} height={14} />
      <Skeleton width={34} height={12} />
      <Skeleton width={WIDTHS[i % WIDTHS.length]} height={12} />
      <span className={styles.grow} />
      <Skeleton width={84} height={12} />
    </div>
  ))
}

function ListLoading({ row }: { row: number }) {
  return (
    <div aria-busy="true" className={styles.loading}>
      <SkeletonRows many={12} row={row} />
    </div>
  )
}

function NoBuilds({ workspace, project, filters, onClear }: NoBuilds.Props) {
  if (hasFilters(filters)) {
    return Object.keys(parseFilters({ ...filters })).join() === 'q' ? (
      <NoResults noun="build" query={filters.q ?? ''} onClear={onClear} />
    ) : (
      <NoFilterResults plural="builds" scope={project ?? workspace} onClear={onClear} />
    )
  }
  return (
    <EmptyState
      icon={<ConstructionIcon />}
      title="No builds yet"
      action={
        project === undefined ? undefined : (
          <CommandBlock
            onCopy={copiedToast('Command')}
            command={`CIRCI_TOKEN=… CIRCI_API_URL=${window.location.origin} \\\n  npx @circi/cli upload ./screenshots --wait`}
          />
        )
      }
    >
      {project === undefined
        ? `Builds from every project in ${workspace} appear here.`
        : 'Upload a folder of screenshots and the first build appears here. Later builds are compared with it once you approve it.'}
    </EmptyState>
  )
}

namespace NoBuilds {
  export interface Props {
    workspace: string
    project: string | undefined
    filters: BuildFilters
    onClear: () => void
  }
}

/** Escape takes back the last thing the list shows, unless a field, a menu or a dialog has the key. */
function useEscape(run: (() => void) | undefined) {
  useEffect(() => {
    if (!run) return undefined
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      const at = event.target instanceof Element ? event.target : null
      if (at && (isEditable(at) || at.closest('[role="dialog"], [role="menu"]'))) return
      event.preventDefault()
      run()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [run])
}
