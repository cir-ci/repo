import { describe, expect, it } from 'vitest'

import {
  activeState,
  chipName,
  dayEnd,
  dayStart,
  fieldValue,
  hasFilters,
  parseBuildsSearch,
  parseFilters,
  suggestionChoices,
  toQuery,
  toWorkspaceQuery,
  toSearch,
  withBranch,
  withDates,
  withState,
  withText,
  without,
} from '#features/builds/list/builds-filters.ts'

describe('builds filters and the URL', () => {
  it('round-trips filters through the search object and the query string', () => {
    const filters = {
      status: 'complete',
      review: 'pending',
      branch: 'feature/x',
      author: 'ada',
      reviewer: 'grace',
      name: 'mobile',
      from: '2026-11-01T00:00:00.000Z',
      to: '2026-11-08T23:59:59.999Z',
    } as const
    expect(parseBuildsSearch({ ...toSearch(filters, 40) })).toEqual({ ...filters, before: 40 })
    const query = new URLSearchParams(toQuery(filters, 40))
    expect(parseBuildsSearch(Object.fromEntries(query))).toEqual({ ...filters, before: 40 })
  })

  it('adds the order to the request, except the default newest first', () => {
    expect(toQuery({}, undefined, 'newest')).toBe('')
    expect(toQuery({}, undefined, 'oldest')).toBe('?order=oldest')
    expect(toQuery({ branch: 'main' }, 40, 'most-changes')).toBe(
      '?branch=main&before=40&order=most-changes',
    )
    expect(toWorkspaceQuery({}, 'abc', 'status')).toBe('?order=status&before=abc')
  })

  it('drops unknown keys and invalid values', () => {
    expect(
      parseBuildsSearch({
        status: 'exploded',
        review: 'maybe',
        branch: '  ',
        author: 7,
        from: 'yesterday',
        to: '',
        sort: 'asc',
        before: '1',
      }),
    ).toEqual({ author: '7' })
  })

  it('normalizes dates to UTC and keeps numeric names as text', () => {
    expect(parseFilters({ from: '2026-11-01T02:00:00+02:00', name: 2024 })).toEqual({
      from: '2026-11-01T00:00:00.000Z',
      name: '2024',
    })
  })

  it('is empty (a bare address) when nothing is set', () => {
    expect(toSearch({})).toEqual({})
    expect(toQuery({})).toBe('')
    expect(hasFilters({})).toBe(false)
    expect(hasFilters({ branch: 'main' })).toBe(true)
  })

  it('escapes values in the query', () => {
    expect(toQuery({ branch: 'a&b c' })).toBe('?branch=a%26b+c')
  })
})

describe('chips', () => {
  it('names a chip by its field and value', () => {
    expect(chipName('status', {})).toBe('Status')
    expect(chipName('status', { review: 'pending' })).toBe('Status: Needs review')
    expect(chipName('branch', { branch: 'main' })).toBe('Branch: main')
    expect(chipName('date', { from: '2026-11-01T00:00:00.000Z' })).toBe('Date: from 2026-11-01')
    const names = new Map([['u1', 'Ada Lovelace']])
    expect(chipName('author', { author: 'u1' }, names)).toBe('Author: Ada Lovelace')
    expect(chipName('reviewer', { reviewer: 'u9' }, names)).toBe('Reviewer: u9')
    expect(chipName('author', { author: 'octocat' }, names)).toBe('Author: octocat')
  })

  it('sets and clears the status choice, replacing both keys', () => {
    const set = withState({ status: 'error', branch: 'main' }, 'review')
    expect(set).toEqual({ branch: 'main', review: 'pending' })
    expect(activeState(set)?.label).toBe('Needs review')
    expect(withState(set, undefined)).toEqual({ branch: 'main' })
  })

  it('sets text and date filters, and clears one field', () => {
    expect(withText({}, 'branch', '  main ')).toEqual({ branch: 'main' })
    expect(withText({ branch: 'main' }, 'branch', '')).toEqual({})
    const dated = withDates({}, '2026-11-01', '2026-11-08')
    expect(dated).toEqual({ from: dayStart('2026-11-01'), to: dayEnd('2026-11-08') })
    expect(dayEnd('2026-11-08')).toBe('2026-11-08T23:59:59.999Z')
    expect(dayStart('nope')).toBeUndefined()
    expect(without({ ...dated, branch: 'x' }, 'date')).toEqual({ branch: 'x' })
  })
})

describe('the branch filter', () => {
  it('keeps an exact branch and a contains search apart, in the URL and on the chip', () => {
    expect(parseFilters({ branch: 'qa/pr20', branchContains: 'qa' })).toEqual({
      branch: 'qa/pr20',
      branchContains: 'qa',
    })
    expect(toQuery({ branchContains: 'qa' })).toBe('?branchContains=qa')
    expect(hasFilters({ branchContains: 'qa' })).toBe(true)
    expect(chipName('branch', { branchContains: 'qa' })).toBe('Branch: contains qa')
    expect(without({ branch: 'a', branchContains: 'b', review: 'pending' }, 'branch')).toEqual({
      review: 'pending',
    })
  })

  it('sets the exact branch when picked or typed as a known one, else contains, else clears', () => {
    const base = { review: 'pending' as const, branchContains: 'old' }
    expect(withBranch(base, 'qa/pr20', { picked: true })).toEqual({
      review: 'pending',
      branch: 'qa/pr20',
    })
    expect(withBranch(base, ' main ', { known: ['main', 'qa/pr20'] })).toEqual({
      review: 'pending',
      branch: 'main',
    })
    expect(withBranch({ branch: 'main' }, 'qa', { known: ['main'] })).toEqual({
      branchContains: 'qa',
    })
    expect(withBranch(base, '  ')).toEqual({ review: 'pending' })
  })
})

describe('toWorkspaceQuery', () => {
  it('is the filters plus the build id cursor', () => {
    expect(toWorkspaceQuery({})).toBe('')
    expect(toWorkspaceQuery({ review: 'pending' }, 'b1')).toBe('?review=pending&before=b1')
    expect(toWorkspaceQuery({}, 'b1')).toBe('?before=b1')
  })
})

describe('suggestionChoices', () => {
  it('keeps one entry per person and tells equal names apart by their value', () => {
    expect(
      suggestionChoices([
        { value: 'u1', label: 'Ada Lovelace' },
        { value: 'octocat', label: 'octocat' },
        { value: 'u2', label: 'Ada Lovelace' },
      ]),
    ).toEqual([
      { value: 'u1', label: 'Ada Lovelace' },
      { value: 'octocat', label: 'octocat' },
      { value: 'u2', label: 'Ada Lovelace · u2' },
    ])
  })
})

describe('the filters of a group', () => {
  it('keeps the state and what is missing from an address, and drops anything else', () => {
    expect(parseFilters({ state: 'no_changes', without: 'author' })).toEqual({
      state: 'no_changes',
      without: 'author',
    })
    expect(parseFilters({ state: 'great', without: 'name' })).toEqual({})
  })

  it('names them on the Status, Author and Branch filters', () => {
    expect(fieldValue('status', { state: 'no_changes' })).toBe('No changes')
    expect(fieldValue('author', { without: 'author' })).toBe('Unknown author')
    expect(fieldValue('branch', { without: 'branch' })).toBe('No branch')
    expect(fieldValue('branch', { without: 'author' })).toBeUndefined()
  })

  it('clears them with their own field only', () => {
    expect(without({ state: 'review', without: 'branch' }, 'status')).toEqual({ without: 'branch' })
    expect(without({ state: 'review', without: 'branch' }, 'branch')).toEqual({ state: 'review' })
    expect(withState({ state: 'review' }, 'approved')).toEqual({ review: 'approved' })
  })
})
