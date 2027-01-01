import { describe, expect, it } from 'vitest'

import { choosing, type SelectionInput, startSelection, trackSelection } from '#lib/selection.ts'

const input = (ids: string[], over: Partial<SelectionInput> = {}): SelectionInput => ({
  ids,
  chosen: undefined,
  scope: 'all',
  first: ids[0],
  ...over,
})
/** The selection after each of the lists, in turn. */
const through = (...steps: SelectionInput[]) =>
  steps.reduce(trackSelection, startSelection(steps[0] ?? input([])))

describe('trackSelection', () => {
  it('starts on the first row, once there are rows', () => {
    expect(through(input([]), input(['a', 'b']))).toMatchObject({ shown: 'a', lost: false })
  })

  it('keeps the row when others arrive above it', () => {
    expect(through(input(['a']), input(['z', 'a']))).toMatchObject({ shown: 'a', lost: false })
  })

  it('goes to the row after one that went, else the one before, and says it was lost', () => {
    const at = { chosen: 'b' }
    expect(through(input(['a', 'b', 'c'], at), input(['a', 'c'], at))).toMatchObject({
      shown: 'c',
      lost: true,
    })
    expect(through(input(['a', 'b'], at), input(['a'], at))).toMatchObject({
      shown: 'a',
      lost: true,
    })
  })

  it('stays lost through further updates, until the person chooses', () => {
    const at = { chosen: 'b' }
    const lost = [input(['a', 'b', 'c'], at), input(['a', 'c'], at), input(['a', 'c', 'd'], at)]
    expect(through(...lost).lost).toBe(true)
    expect(through(...lost, input(['a', 'c', 'd'], { chosen: 'a' }))).toMatchObject({
      shown: 'a',
      lost: false,
    })
  })

  it('remembers where the row was while the list is empty for a moment', () => {
    const at = { chosen: 'b' }
    expect(through(input(['a', 'b', 'c'], at), input([], at), input(['a', 'c'], at)).shown).toBe(
      'c',
    )
  })

  it('starts over when the person asks for other rows', () => {
    const next = input(['x', 'y'], { chosen: 'b', scope: 'mine' })
    expect(through(input(['a', 'b'], { chosen: 'b' }), next)).toMatchObject({
      shown: 'x',
      lost: false,
    })
  })

  it('finds the choice again when the rows asked for have it', () => {
    const at = { chosen: 'b' }
    const opened = input(['a', 'b'], { ...at, scope: 'opened' })
    expect(through(input(['a'], at), opened)).toMatchObject({ shown: 'b', lost: false })
  })

  it('shows the first row for a choice that is not here yet, and the choice once it comes', () => {
    const at = { chosen: 'new' }
    const early = [input(['a', 'b'], at), input(['b'], at)]
    expect(through(...early)).toMatchObject({ shown: 'b', awaited: 'new', lost: false })
    expect(through(...early, input(['b', 'new'], at))).toMatchObject({
      shown: 'new',
      awaited: undefined,
      lost: false,
    })
  })

  it('stops waiting for it once the person chooses another', () => {
    const at = { chosen: 'new' }
    const moved = choosing(through(input(['a', 'b'], at)), 'b', ['a', 'b'])
    // The address still says `new` for a moment, and then what was chosen.
    const later = trackSelection(moved, input(['a', 'b', 'new'], at))
    expect(later).toMatchObject({ shown: 'b', lost: false })
    expect(trackSelection(later, input(['a', 'b', 'new'], { chosen: 'b' })).shown).toBe('b')
  })

  it('goes back to a row that was away for a moment', () => {
    const at = { chosen: 'b' }
    const back = [input(['a', 'b', 'c'], at), input(['a', 'c'], at), input(['a', 'b', 'c'], at)]
    expect(through(...back)).toMatchObject({ shown: 'b', lost: false })
  })

  it('counts each time another row is shown unasked, and no other', () => {
    const at = { chosen: 'b' }
    const twice = through(input(['a', 'b', 'c'], at), input(['a', 'c'], at), input(['a'], at))
    expect(twice).toMatchObject({ shown: 'a', handovers: 2 })
    const asked = trackSelection(choosing(twice, 'a', ['a']), input(['a'], { chosen: 'a' }))
    expect(asked.handovers).toBe(2)
  })

  it('returns the same object when nothing changed', () => {
    const state = through(input(['a', 'b']), input(['a', 'b']))
    expect(trackSelection(state, input(['a', 'b']))).toBe(state)
  })
})
