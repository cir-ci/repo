import { useEffect, useState } from 'react'

import { REST_MS } from './use-resting-write.ts'

/**
 * True once the component has been on screen for a moment. For what is loaded about the selected
 * item, whose component has the item's `key`: someone who holds J asks the server only about the
 * item they stop at. What is cached shows at once anyway.
 */
export function useStays(ms: number = REST_MS): boolean {
  const [stays, setStays] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setStays(true), ms)
    return () => clearTimeout(timer)
  }, [ms])
  return stays
}
