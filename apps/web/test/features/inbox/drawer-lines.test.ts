import type { Inbox } from '@circi/api'
import { describe, expect, it } from 'vitest'

import {
  notificationFields,
  notificationHeading,
  notificationLine,
} from '#features/inbox/drawer-lines.ts'

const item = (over: Partial<Inbox.Item>): Inbox.Item => ({
  id: 'n1',
  kind: 'review_requested',
  createdAt: '2026-11-01T00:00:00.000Z',
  readAt: null,
  snoozedUntil: null,
  payload: {},
  actor: { id: 'u2', name: 'Grace Hopper', image: null },
  build: {
    number: 7,
    name: 'default',
    title: 'New checkout',
    branch: 'main',
    prNumber: null,
    commitSha: 'abc',
    status: 'complete',
    reviewStatus: 'pending',
  },
  changes: null,
  request: null,
  project: { slug: 'web', name: 'Web App' },
  workspace: { slug: 'acme', name: 'Acme' },
  alsoInReviews: false,
  ...over,
})

describe("a notification's two lines in the drawer", () => {
  it('says where a build failed', () => {
    const { build } = item({})
    const failed = item({
      kind: 'triage_assigned',
      payload: { label: 'Build #7', count: 1 },
      build: build && { ...build, status: 'error' },
    })
    expect(notificationHeading(failed)).toBe('Build #7 failed on main')
  })

  it('can be found by its heading', () => {
    expect(notificationFields(item({}))).toContain('#7 New checkout')
  })

  it('names the build by its title, or by its number without one', () => {
    const { build } = item({})
    expect(notificationHeading(item({}))).toBe('#7 New checkout')
    expect(notificationHeading(item({ build: build && { ...build, title: null } }))).toBe(
      'Build #7',
    )
  })

  it.each([
    [{}, 'Grace asked you to review'],
    [{ actor: null }, 'A review rule asked you to review'],
    [{ kind: 'build_approved' }, 'Grace approved it'],
    [{ kind: 'mentioned', payload: { snippet: 'Why?' } }, 'Grace: Why?'],
    [{ kind: 'mentioned' }, 'Grace mentioned you'],
    [{ kind: 'review_overdue' }, 'Your review is overdue'],
    [{ kind: 'review_overdue', payload: { cc: true } }, "Grace's review is overdue"],
  ] satisfies [Partial<Inbox.Item>, string][])('%j says "%s"', (over, line) => {
    expect(notificationLine(item(over))).toBe(line)
  })

  it('says what happened first when there is no build', () => {
    const notice = item({ build: null, kind: 'mentioned' })
    expect(notificationHeading(notice)).not.toBe('')
    expect(notificationHeading(notice)).not.toContain('Build #')
  })
})
