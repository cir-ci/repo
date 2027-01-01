import { describe, expect, it } from 'vitest'

import { isId } from '#src/git/support.ts'

describe('isId', () => {
  it('takes a number in its one spelling', () => {
    expect(['7', '120'].every(isId)).toBe(true)
    expect(['', '0', '07', '007', '7.0', '+7', ' 7', '7a'].some(isId)).toBe(false)
  })
})
