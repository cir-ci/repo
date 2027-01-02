import {
  Button,
  CloseIcon,
  IconButton,
  ListFilterIcon,
  PlusIcon,
  Popover,
  Select,
  SlidersIcon,
  Text,
  Toggle,
} from '@circi/ui'
import { useQuery } from '@tanstack/react-query'
import { useId } from 'react'

import {
  type BuildFilters,
  FILTER_FIELDS,
  type FilterField,
  fieldValue,
  hasFilters,
  without,
} from '#features/builds/list/builds-filters.ts'
import { GROUP_LABEL, GROUPS, ORDER_LABEL, ORDERS } from '#features/builds/list/display-options.ts'
import { workspaceQuery } from '#features/members/api.ts'
import { useNextDisplayStore } from '#lib/stores/next-display-store.ts'

import { type NextDisplay, PROPERTIES, PROPERTY_LABEL } from './display.ts'
import { FIELD_ICON, FilterPicker, StateGlyph } from './FilterPicker.tsx'

import styles from './ListControls.module.css'

/** Which of the list's popovers is open: a filter's own, the one that adds a filter (from the bar or beside the tokens), the display options. */
export type OpenControl = FilterField | 'add' | 'more' | 'display' | undefined

/** Filter and Display, at the end of the tabs' row. F and ⇧V open them. */
export function ListControls({ workspace, project, filters, onChange, open, onOpen }: Controls) {
  return (
    <>
      <Popover
        label="Filter"
        align="end"
        open={open === 'add'}
        onOpenChange={(next) => onOpen(next ? 'add' : undefined)}
        trigger={
          <Button
            className={styles.control}
            variant="ghost"
            aria-label="Filter"
            aria-keyshortcuts="f"
            data-filter-button=""
          >
            <ListFilterIcon size={14} />
            <span className={styles.word}>Filter</span>
          </Button>
        }
      >
        <FilterPicker
          workspace={workspace}
          project={project}
          filters={filters}
          onChange={onChange}
        />
      </Popover>
      <Popover
        label="Display options"
        align="end"
        open={open === 'display'}
        onOpenChange={(next) => onOpen(next ? 'display' : undefined)}
        trigger={
          <Button
            className={styles.control}
            variant="ghost"
            aria-label="Display"
            aria-keyshortcuts="shift+v"
          >
            <SlidersIcon size={14} />
            <span className={styles.word}>Display</span>
          </Button>
        }
      >
        <DisplayEditor />
      </Popover>
    </>
  )
}

function DisplayEditor() {
  const display = useNextDisplayStore((s) => s.display)
  const set = useNextDisplayStore((s) => s.setDisplay)
  const shown = useId()
  const choose = <K extends 'groupBy' | 'order'>(
    key: K,
    from: readonly NextDisplay[K][],
    value: string,
  ) => {
    const found = from.find((v) => v === value)
    if (found) set({ [key]: found })
  }
  return (
    <div className={styles.display}>
      <Select
        label="Grouping"
        className={styles.option}
        value={display.groupBy}
        items={GROUPS.map((g) => ({ value: g, label: GROUP_LABEL[g] }))}
        onValueChange={(v) => choose('groupBy', GROUPS, v)}
      />
      <Select
        label="Ordering"
        className={styles.option}
        value={display.order}
        items={ORDERS.map((o) => ({ value: o, label: ORDER_LABEL[o] }))}
        onValueChange={(v) => choose('order', ORDERS, v)}
      />
      <div role="group" aria-labelledby={shown} className={styles.properties}>
        <span id={shown} className={styles.heading}>
          Visible properties
        </span>
        {PROPERTIES.map((p) => (
          <Toggle
            key={p}
            className={styles.property}
            pressed={display.show.includes(p)}
            onPressedChange={(on) =>
              set({ show: PROPERTIES.filter((q) => (q === p ? on : display.show.includes(q))) })
            }
          >
            {PROPERTY_LABEL[p]}
          </Toggle>
        ))}
      </div>
    </div>
  )
}

/** The word between a filter and its value. */
const relation = (field: FilterField, filters: BuildFilters) =>
  field === 'branch' && filters.branch === undefined && filters.branchContains !== undefined
    ? 'contains'
    : 'is'

/** The filters in force, one token each: press it to change it, × to remove it. */
export function FilterTokens({
  workspace,
  project,
  filters,
  onChange,
  open,
  onOpen,
  onSaveView,
  savedAs,
  older,
  onNewest,
}: FilterTokens.Props) {
  // Names for the author and reviewer filters, which hold user IDs.
  const members = useQuery({ ...workspaceQuery(workspace), staleTime: 60_000 })
  const names = members.isPending
    ? undefined
    : new Map((members.data?.members ?? []).map((m) => [m.userId, m.user.name]))
  // A filter taken from a group of the list says which kind of author it means (`login:ada`).
  const author = filters.author?.replace(/^(login|member):/, '')
  if (names && filters.author !== undefined && author !== undefined && author !== filters.author)
    names.set(filters.author, names.get(author) ?? author)
  const active = FILTER_FIELDS.filter((f) => fieldValue(f.field, filters) !== undefined)
  if (active.length === 0 && older === undefined) return null
  return (
    <div className={styles.tokens} role="group" aria-label="Filters">
      {active.map(({ field, label }) => {
        const contains = relation(field, filters) === 'contains'
        const value = contains
          ? (filters.branchContains ?? '')
          : (fieldValue(field, filters, names) ?? '')
        return (
          <span key={field} className={styles.token}>
            <Popover
              label={`Filter by ${label.toLowerCase()}`}
              open={open === field}
              onOpenChange={(next) => onOpen(next ? field : undefined)}
              trigger={
                <button type="button" className={styles.edit}>
                  {FIELD_ICON[field]}
                  {label} <span className={styles.relation}>{relation(field, filters)}</span>{' '}
                  {field === 'status' && filters.state ? (
                    <StateGlyph state={filters.state} />
                  ) : null}
                  <span className={styles.value}>{value}</span>
                </button>
              }
            >
              <FilterPicker
                workspace={workspace}
                project={project}
                field={field}
                filters={filters}
                onChange={onChange}
              />
            </Popover>
            <IconButton
              label={`Remove the ${label.toLowerCase()} filter`}
              className={styles.remove}
              onClick={() => onChange(without(filters, field))}
            >
              <CloseIcon size={12} />
            </IconButton>
          </span>
        )
      })}
      {older === undefined ? null : (
        <span className={styles.token}>
          <span className={styles.edit}>Older than #{older}</span>
          <IconButton label="Show the newest builds" className={styles.remove} onClick={onNewest}>
            <CloseIcon size={12} />
          </IconButton>
        </span>
      )}
      {active.length > 0 ? (
        <>
          <Popover
            label="Add a filter"
            open={open === 'more'}
            onOpenChange={(next) => onOpen(next ? 'more' : undefined)}
            trigger={
              <IconButton label="Add a filter">
                <PlusIcon size={14} />
              </IconButton>
            }
          >
            <FilterPicker
              workspace={workspace}
              project={project}
              filters={filters}
              onChange={onChange}
            />
          </Popover>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onChange(filters.q === undefined ? {} : { q: filters.q })}
          >
            Clear
          </Button>
        </>
      ) : null}
      {!onSaveView || !hasFilters(filters) ? null : savedAs === undefined ? (
        <Button size="sm" variant="ghost" onClick={onSaveView}>
          Save view
        </Button>
      ) : (
        <Text variant="small" tone="secondary" role="status">
          Saved as {savedAs}
        </Text>
      )}
    </div>
  )
}

interface Controls {
  workspace: string
  project: string | undefined
  filters: BuildFilters
  onChange: (filters: BuildFilters) => void
  open: OpenControl
  onOpen: (open: OpenControl) => void
}

export namespace FilterTokens {
  export interface Props extends Controls {
    /** Absent where saving isn't offered (a saved view's own page). */
    onSaveView: (() => void) | undefined
    /** The saved view these filters already are. */
    savedAs: string | undefined
    /** The list starts after this build (an old link's `?before=`). */
    older: number | undefined
    onNewest: () => void
  }
}
