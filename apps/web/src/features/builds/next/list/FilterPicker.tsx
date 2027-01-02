import type { Status } from '@circi/ui'
import {
  Avatar,
  GitBranchIcon,
  HistoryIcon,
  ListFilterIcon,
  ReviewIcon,
  StatusIcon,
  UserIcon,
  UsersIcon,
} from '@circi/ui'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type ReactNode, useDeferredValue, useState } from 'react'

import { DateEditor } from '#features/builds/list/BuildFilterBar.tsx'
import {
  type BuildFilters,
  dayOf,
  fieldValue,
  FILTER_FIELDS,
  type FilterField,
  STATE_LABEL,
  type StateName,
  STATES,
  suggestionChoices,
  withBranch,
  withDates,
  without,
  withText,
} from '#features/builds/list/builds-filters.ts'
import { branchesQuery, suggestionsQuery } from '#features/projects/api/index.ts'

import { buildCountsQuery } from './pages.ts'
import { PickList } from './PickList.tsx'

const STATE_ICON: Record<StateName, Status> = {
  uploading: 'uploading',
  processing: 'processing',
  review: 'needs-review',
  failed: 'failed',
  rejected: 'rejected',
  approved: 'approved',
  no_changes: 'approved',
  expired: 'expired',
}

/** A state's glyph beside its word. */
export const StateGlyph = ({ state, size }: { state: StateName; size?: number }) => (
  <StatusIcon status={STATE_ICON[state]} decorative {...(size ? { size } : {})} />
)

export const isState = (key: string): key is StateName => STATES.some((s) => s === key)

export const FIELD_ICON: Record<FilterField, ReactNode> = {
  status: <ReviewIcon size={14} />,
  branch: <GitBranchIcon size={14} />,
  author: <UserIcon size={14} />,
  reviewer: <UsersIcon size={14} />,
  name: <ListFilterIcon size={14} />,
  date: <HistoryIcon size={14} />,
}

const labelOf = (field: FilterField) => FILTER_FIELDS.find((f) => f.field === field)?.label ?? field
const title = (field: FilterField) => `Filter by ${labelOf(field).toLowerCase()}`
const has = (text: string, query: string) => text.toLowerCase().includes(query.trim().toLowerCase())

/**
 * The filter popover's content: first what to filter by, then its values. With a `field` it starts
 * at that field's values (a token that was pressed).
 */
export function FilterPicker({ field: start, ...rest }: FilterPicker.Props) {
  const [field, setField] = useState(start)
  const [text, setText] = useState('')
  if (field === undefined) {
    return (
      <PickList
        label="Add a filter"
        text={text}
        onTextChange={setText}
        options={FILTER_FIELDS.filter((f) => has(f.label, text)).map((f) => ({
          key: f.field,
          label: f.label,
          icon: FIELD_ICON[f.field],
        }))}
        onPick={(key) => {
          setText('')
          setField(FILTER_FIELDS.find((f) => f.field === key)?.field)
        }}
        emptyText="No such filter"
      />
    )
  }
  const values = { ...rest, onBack: start ? undefined : () => setField(undefined) }
  if (field === 'status') return <StatusValues {...values} />
  if (field === 'branch') return <BranchValues {...values} />
  if (field === 'name') return <NameValues {...values} />
  if (field === 'date') return <DateValues {...values} />
  return <PersonValues key={field} field={field} {...values} />
}

interface ValuesProps extends Omit<FilterPicker.Props, 'field'> {
  onBack: (() => void) | undefined
}

function StatusValues({ workspace, project, filters, onChange, onBack }: ValuesProps) {
  const [text, setText] = useState('')
  const rest = without(filters, 'status')
  const counts = useQuery(buildCountsQuery(workspace, project, 'status', rest))
  return (
    <PickList
      label={title('status')}
      text={text}
      onTextChange={setText}
      onBack={onBack}
      options={STATES.filter((s) => has(STATE_LABEL[s], text)).map((s) => ({
        key: s,
        label: STATE_LABEL[s],
        icon: <StateGlyph state={s} />,
        count: counts.data && (counts.data.groups.find((g) => g.key === s)?.count ?? 0),
        checked: fieldValue('status', filters) === STATE_LABEL[s],
      }))}
      onPick={(key) => {
        if (isState(key)) onChange(filters.state === key ? rest : { ...rest, state: key })
      }}
      emptyText="No such status"
    />
  )
}

function BranchValues({ workspace, project, filters, onChange, onBack }: ValuesProps) {
  const [text, setText] = useState('')
  const typed = useDeferredValue(text.trim())
  const { data } = useQuery({
    ...branchesQuery(workspace, project, typed),
    placeholderData: keepPreviousData,
  })
  const counts = useQuery(
    buildCountsQuery(workspace, project, 'branch', without(filters, 'branch')),
  )
  const names = (data?.branches ?? []).map((b) => b.name)
  return (
    <PickList
      label={title('branch')}
      text={text}
      onTextChange={setText}
      onBack={onBack}
      options={[
        ...names.map((name) => ({
          key: `=${name}`,
          label: name,
          count: counts.data?.groups.find((g) => g.key === name)?.count,
          checked: filters.branch === name,
        })),
        ...(typed === '' ? [] : [{ key: '~', label: `Contains “${typed}”` }]),
      ]}
      onPick={(key) =>
        onChange(
          key === '~'
            ? withBranch(filters, typed)
            : filters.branch === key.slice(1)
              ? without(filters, 'branch')
              : withBranch(filters, key.slice(1), { picked: true }),
        )
      }
      emptyText={data ? 'No branches yet' : 'Loading branches'}
    />
  )
}

function PersonValues({
  workspace,
  project,
  field,
  filters,
  onChange,
  onBack,
}: ValuesProps & { field: 'author' | 'reviewer' }) {
  const [text, setText] = useState('')
  const typed = useDeferredValue(text.trim())
  const { data } = useQuery({
    ...suggestionsQuery(workspace, field, typed),
    placeholderData: keepPreviousData,
  })
  const counts = useQuery({
    ...buildCountsQuery(workspace, project, 'author', without(filters, 'author')),
    enabled: field === 'author',
  })
  return (
    <PickList
      label={title(field)}
      text={text}
      onTextChange={setText}
      onBack={onBack}
      options={suggestionChoices(data?.suggestions ?? []).map((choice) => ({
        key: choice.value,
        label: choice.label,
        icon: <Avatar type="user" id={choice.value} name="" image={null} size={18} />,
        count: counts.data?.groups.find(
          (g) =>
            g.key === `login:${choice.value.toLowerCase()}` || g.key === `member:${choice.value}`,
        )?.count,
        checked: filters[field] === choice.value,
      }))}
      onPick={(value) =>
        onChange(
          filters[field] === value
            ? without(filters, field)
            : withText(without(filters, field), field, value),
        )
      }
      emptyText={data ? 'Nobody by that name' : 'Loading people'}
    />
  )
}

function NameValues({ filters, onChange, onBack }: ValuesProps) {
  const [text, setText] = useState(filters.name ?? '')
  return (
    <PickList
      label={title('name')}
      text={text}
      onTextChange={setText}
      onBack={onBack}
      options={text.trim() === '' ? [] : [{ key: 'is', label: `Named “${text.trim()}”` }]}
      onPick={() => onChange(withText(filters, 'name', text))}
      emptyText="Type the name a build was uploaded with"
    />
  )
}

const DAY = 24 * 3600_000
const RANGES = [
  { days: 1, label: 'Last 24 hours' },
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' },
]

function DateValues({ filters, onChange, onBack }: ValuesProps) {
  const [text, setText] = useState('')
  const [own, setOwn] = useState(filters.from !== undefined || filters.to !== undefined)
  const [now] = useState(() => Date.now())
  if (own) return <DateEditor filters={filters} onChange={onChange} />
  return (
    <PickList
      label={title('date')}
      text={text}
      onTextChange={setText}
      onBack={onBack}
      options={[
        ...RANGES.map((r) => ({ key: String(r.days), label: r.label })),
        { key: 'own', label: 'Between two dates' },
      ].filter((o) => has(o.label, text))}
      onPick={(key) => {
        if (key === 'own') setOwn(true)
        else
          onChange(withDates(filters, dayOf(new Date(now - Number(key) * DAY).toISOString()), ''))
      }}
      emptyText="No such range"
    />
  )
}

export namespace FilterPicker {
  export interface Props {
    workspace: string
    project: string | undefined
    /** Start at this field's values. */
    field?: FilterField | undefined
    filters: BuildFilters
    onChange: (filters: BuildFilters) => void
  }
}
