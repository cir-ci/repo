import { describe, expect, it } from 'vitest'

import { validateBuildSearch } from '#features/builds/search.ts'
import {
  isAvailable,
  isHandledElsewhere,
  isSubmitKey,
  SHORTCUTS,
  shortcutFor,
  shortcutGroups,
} from '#lib/shortcuts.ts'

describe('shortcutFor', () => {
  it('maps the review keys to actions', () => {
    expect(shortcutFor('j')?.action).toEqual({ type: 'next' })
    expect(shortcutFor('k')?.action).toEqual({ type: 'previous' })
    expect(shortcutFor('a')?.action).toEqual({ type: 'approve' })
    expect(shortcutFor('shift+a')?.action).toEqual({ type: 'approveAll' })
    expect(shortcutFor('r')?.action).toEqual({ type: 'reject' })
    expect(shortcutFor('?')?.action).toEqual({ type: 'help' })
  })

  it('maps 1 to 3 to the view modes in order', () => {
    expect(['1', '2', '3'].map((k) => shortcutFor(k)?.action)).toEqual([
      { type: 'mode', mode: 'side' },
      { type: 'mode', mode: 'diff' },
      { type: 'mode', mode: 'slider' },
    ])
  })

  it('ignores other keys and lists each key once per scope', () => {
    expect(shortcutFor('w')).toBeUndefined()
    expect(new Set(SHORTCUTS.map((s) => `${s.scope}:${s.key}`)).size).toBe(SHORTCUTS.length)
  })
})

const keys = (enabled: boolean) =>
  shortcutGroups(enabled).flatMap((g) => g.shortcuts.map((s) => s.key))

describe('build review keys', () => {
  it("offers the next design's own keys only there", () => {
    const own = ['n', 'shift+n', 'z', '=', '-', 'o', 'p', 'i', 'shift+j', 'shift+k']
    const offered = (next: boolean) =>
      own.filter((key) => {
        const shortcut = shortcutFor(key)
        return shortcut !== undefined && isAvailable(shortcut, false, false, next)
      })
    expect(offered(false)).toEqual([])
    expect(offered(true)).toEqual(own)
  })

  it('declares comment, request review, submit and the Design mode once each', () => {
    expect(shortcutFor('c')?.action).toEqual({ type: 'comment' })
    expect(shortcutFor('shift+r')?.action).toEqual({ type: 'requestReview' })
    // ⌘↵ is also "open in a new tab" on a list, so the build page's one is found by its scope.
    expect(
      SHORTCUTS.find((s) => s.key === 'mod+Enter' && s.scope === 'build-review')?.action,
    ).toEqual({
      type: 'submit',
    })
    expect(shortcutFor('4')?.action).toEqual({ type: 'mode', mode: 'design' })
  })

  it('offers the Design mode only when it is enabled', () => {
    const design = shortcutFor('4')
    expect(design && isAvailable(design, false)).toBe(false)
    expect(design && isAvailable(design, true)).toBe(true)
    expect(keys(false)).not.toContain('4')
    expect(keys(true)).toContain('4')
    expect(keys(false)).toEqual(expect.arrayContaining(['c', 'shift+r', 'mod+Enter']))
  })

  it('recognises command-enter and control-enter, not plain enter', () => {
    const e = { key: 'Enter', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }
    expect(isSubmitKey({ ...e, metaKey: true })).toBe(true)
    expect(isSubmitKey({ ...e, ctrlKey: true })).toBe(true)
    expect(isSubmitKey(e)).toBe(false)
  })
})

describe('isHandledElsewhere', () => {
  it('leaves keys with a modifier to the browser', () => {
    expect(isHandledElsewhere(null, { metaKey: true, ctrlKey: false, altKey: false })).toBe(true)
    expect(isHandledElsewhere(null, { metaKey: false, ctrlKey: true, altKey: false })).toBe(true)
    expect(isHandledElsewhere(null, { metaKey: false, ctrlKey: false, altKey: true })).toBe(true)
  })
})

describe('validateBuildSearch', () => {
  it('keeps a screenshot name and a known mode', () => {
    expect(validateBuildSearch({ shot: 'login', mode: 'slider' })).toEqual({
      shot: 'login',
      mode: 'slider',
    })
  })

  it('reads the old "swipe" mode as the slider', () => {
    expect(validateBuildSearch({ mode: 'slider' })).toEqual({ mode: 'slider' })
  })

  it('reads a stored or linked "overlay" mode as Diff', () => {
    expect(validateBuildSearch({ mode: 'overlay' })).toEqual({ mode: 'diff' })
  })

  it('drops anything else', () => {
    expect(validateBuildSearch({ shot: '', mode: 'wiggle' })).toEqual({})
    expect(validateBuildSearch({ shot: 3, mode: 2 })).toEqual({})
  })

  it('accepts the Design mode', () => {
    expect(validateBuildSearch({ mode: 'design' })).toEqual({ mode: 'design' })
  })
})
