/**
 * The title fields of a `pull_request` event: the title, and when the pull request was last changed
 * as the host tells it, in whole seconds (a host's webhooks and its API can differ in precision).
 */
export function titled(
  title: string | null | undefined,
  updatedAt: unknown,
): { title?: string; titleUpdatedAt?: string } {
  if (!title) return {}
  const ms = typeof updatedAt === 'string' ? Date.parse(updatedAt) : Number.NaN
  if (Number.isNaN(ms)) return { title }
  return { title, titleUpdatedAt: new Date(Math.floor(ms / 1000) * 1000).toISOString() }
}
