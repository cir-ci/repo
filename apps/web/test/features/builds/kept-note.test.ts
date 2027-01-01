import type { Review } from '@circi/api'
import { describe, expect, it } from 'vitest'

import { keptNote } from '#features/builds/api/index.ts'

const answer = (keptOnDefaultBranch?: number[]): Review.Decided => ({
  build: {
    number: 7,
    status: 'complete',
    conclusion: 'changes_detected',
    reviewStatus: 'rejected',
  },
  undo: null,
  ...(keptOnDefaultBranch ? { keptOnDefaultBranch } : {}),
})

describe('keptNote', () => {
  it('names the builds of the default branch that keep the decision, or counts many', () => {
    expect(keptNote(answer())).toBe('')
    expect(keptNote(answer([12]))).toBe('. Build #12 on the default branch stays as it is')
    expect(keptNote(answer([12, 14]))).toBe(
      '. Builds #12 and #14 on the default branch stay as they are',
    )
    expect(keptNote(answer([12, 14, 15]))).toBe('. 3 builds on the default branch stay as they are')
  })
})
