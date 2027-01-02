import { useEffect, useRef, useState } from 'react'

/**
 * `run` as a function that stays the same between renders and always calls the latest one: for the
 * callbacks of memoized rows. Call it from events only, never while rendering.
 */
export function useStable<A extends unknown[]>(run: (...args: A) => void): (...args: A) => void {
  const latest = useRef(run)
  useEffect(() => {
    latest.current = run
  })
  const [stable] = useState(
    () =>
      (...args: A) =>
        latest.current(...args),
  )
  return stable
}
