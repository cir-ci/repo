import { setTimeout as sleep } from 'node:timers/promises'

import { describe, expect, it } from 'vitest'

import { PixelBudget } from '#src/pixel-budget.ts'

describe('PixelBudget', () => {
  it('keeps what runs at once within the budget, in order, and runs an oversized one alone', async () => {
    const budget = new PixelBudget(100)
    const running = new Map<string, number>()
    const seen: string[] = []
    const work = (name: string, pixels: number) =>
      budget.run(pixels, async () => {
        running.set(name, pixels)
        seen.push([...running.keys()].join('+'))
        await sleep(5)
        running.delete(name)
      })
    await Promise.all([work('a', 60), work('b', 40), work('huge', 500), work('c', 10)])
    expect(seen).toEqual(['a', 'a+b', 'huge', 'c'])
  })

  it('gives the pixels back when the work fails', async () => {
    const budget = new PixelBudget(10)
    await expect(
      budget.run(10, async () => {
        throw new Error('no')
      }),
    ).rejects.toThrow('no')
    expect(await budget.run(10, async () => 'ran')).toBe('ran')
  })
})
