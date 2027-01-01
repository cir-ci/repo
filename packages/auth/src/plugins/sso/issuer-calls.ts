import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * better-auth calls a workspace's identity provider itself, with the global `fetch` and no way to
 * give it another. So while it handles a workspace's single sign-on, the global `fetch` hands the
 * calls made in that request to `issuerFetch`, which follows the same rules as every other
 * address a workspace enters. Calls made anywhere else are untouched.
 */

const calls = new AsyncLocalStorage<typeof fetch>()
const routed = new WeakSet<typeof fetch>()

function routeGlobalFetch(): void {
  const original = globalThis.fetch
  if (routed.has(original)) return
  const route: typeof fetch = (input, init) => (calls.getStore() ?? original)(input, init)
  routed.add(route)
  globalThis.fetch = route
}

/** Runs `run` with its `fetch` calls held to the rules for typed-in addresses. */
export function withIssuerCalls<T>(
  issuerFetch: typeof fetch | undefined,
  run: () => Promise<T>,
): Promise<T> {
  routeGlobalFetch()
  return calls.run(issuerFetch ?? noIssuerFetch, run)
}

const noIssuerFetch: typeof fetch = () =>
  Promise.reject(new Error('This server was set up without a way to call identity providers'))

/** Runs `run` as if outside of `withIssuerCalls`: for the operator's own addresses. */
export const outsideIssuerCalls = <T>(run: () => T): T => calls.exit(run)
