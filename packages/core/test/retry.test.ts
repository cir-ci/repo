import { describe, expect, it } from 'vitest'

import {
  askedWaitMs,
  DEFAULT_RETRY_BACKOFF,
  isOutage,
  MAX_RETRY_AFTER_MS,
  OUTAGE_MAX_ATTEMPTS,
  retryDelayMs,
} from '../src/index.ts'

describe('retryDelayMs', () => {
  it('keeps the production schedule: 2 s, 4 s, 8 s ... capped at 5 minutes', () => {
    expect([1, 2, 3, 4, 7].map((n) => retryDelayMs(n))).toEqual([
      2_000, 4_000, 8_000, 16_000, 128_000,
    ])
    expect(retryDelayMs(9)).toBe(300_000)
    expect(retryDelayMs(30)).toBe(DEFAULT_RETRY_BACKOFF.maxMs)
  })

  it('scales with the configured base and cap', () => {
    const fast = { baseMs: 250, maxMs: 1_000 }
    expect([1, 2, 3, 4, 5].map((n) => retryDelayMs(n, fast))).toEqual([
      250, 500, 1_000, 1_000, 1_000,
    ])
  })
})

describe('outages', () => {
  it('are retried for more than an hour', () => {
    const waits = Array.from({ length: OUTAGE_MAX_ATTEMPTS - 1 }, (_, i) => retryDelayMs(i + 1))
    expect(waits.reduce((a, b) => a + b, 0)).toBeGreaterThan(60 * 60_000)
  })

  it.each([
    ['a refused connection', Object.assign(new Error('x'), { code: 'ECONNREFUSED' })],
    [
      "fetch's wrapped failure",
      new TypeError('fetch failed', { cause: Object.assign(new Error(), { code: 'ENOTFOUND' }) }),
    ],
    [
      'every address refused',
      new AggregateError([Object.assign(new Error(), { code: 'ETIMEDOUT' })], 'all failed'),
    ],
    ['a timeout', new DOMException('timed out', 'TimeoutError')],
    ['a 502', Object.assign(new Error('Bad gateway'), { status: 502 })],
    [
      'S3 answering 503',
      Object.assign(new Error('SlowDown'), { $metadata: { httpStatusCode: 503 } }),
    ],
    ['a rate limit', Object.assign(new Error('limited'), { status: 403, retryAfter: 60 })],
    ['Postgres shutting down', Object.assign(new Error('x'), { code: '57P01' })],
    ['a dropped pool connection', new Error('Connection terminated unexpectedly')],
  ])('%s is one', (_what, err) => {
    expect(isOutage(err)).toBe(true)
  })

  it.each([
    ['a bug', new TypeError('undefined is not a function')],
    ['a missing repository', Object.assign(new Error('Not Found'), { status: 404 })],
    ['a query error', Object.assign(new Error('x'), { code: '23505' })],
    ['a missing file', Object.assign(new Error('x'), { code: 'ENOENT' })],
    ['not an error', 'boom'],
  ])('%s is not', (_what, err) => {
    expect(isOutage(err)).toBe(false)
  })

  it('waits as long as the host asked, up to a cap', () => {
    expect(askedWaitMs(Object.assign(new Error('x'), { retryAfter: 90 }))).toBe(90_000)
    expect(askedWaitMs(Object.assign(new Error('x'), { retryAfter: 1e9 }))).toBe(MAX_RETRY_AFTER_MS)
    expect(askedWaitMs(new Error('x'))).toBe(0)
  })
})
