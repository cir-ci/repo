import { setTimeout as sleep } from 'node:timers/promises'

import { describe, expect, it } from 'vitest'

import { mapLimit } from '#src/pipeline/concurrency.ts'

describe('mapLimit', () => {
  it('works through every item, at most `limit` at a time', async () => {
    const done: number[] = []
    let running = 0
    let most = 0
    await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      running += 1
      most = Math.max(most, running)
      await sleep(1)
      running -= 1
      done.push(n)
    })
    expect(done.toSorted((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(most).toBe(3)
  })

  it('starts nothing after a failure, and rejects only once the work in flight is done', async () => {
    const started: number[] = []
    const finished: number[] = []
    const run = mapLimit(
      Array.from({ length: 50 }, (_, i) => i),
      4,
      async (n) => {
        started.push(n)
        if (n === 0) throw new Error('first')
        await sleep(20)
        finished.push(n)
        if (n === 2) throw new Error('second')
      },
    )
    await expect(run).rejects.toThrow('first')
    expect(finished).toEqual([1, 2, 3])
    await sleep(60)
    expect(started).toEqual([0, 1, 2, 3])
  })
})
