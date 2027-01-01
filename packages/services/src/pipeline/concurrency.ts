/**
 * Runs `fn` over `items` with at most `limit` in flight. After the first failure no further item
 * starts, and the call rejects with that failure once the ones in flight are done: whoever tries
 * again never runs beside what is left of this pass.
 */
export async function mapLimit<T>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0
  const failures: unknown[] = []
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length && failures.length === 0) {
      const item = items[next]
      next += 1
      try {
        // oxlint-disable-next-line no-await-in-loop -- each lane works through items one at a time
        if (item !== undefined) await fn(item)
      } catch (err) {
        failures.push(err)
      }
    }
  })
  await Promise.all(lanes)
  if (failures.length > 0) throw failures[0]
}
