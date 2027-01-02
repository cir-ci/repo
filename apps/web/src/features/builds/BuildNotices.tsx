import type { Build } from '@circi/api'
import { Banner, Text } from '@circi/ui'

import { isActive } from '#features/builds/api/index.ts'

import { unreadableCount } from './review-model.ts'

/**
 * What needs saying about a build above its screenshots; nothing otherwise. The comparison itself
 * ("Compared with build #33 ...") is in the Details tab.
 */
export function BuildNotices({ data, error, className }: BuildNotices.Props) {
  const { build } = data
  const active = isActive(build.status)
  const comparison = baselineBanner(data)
  const unreadable = build.status === 'complete' ? unreadableCount(data.diffs) : 0
  if (!comparison && !error && !build.errorMessage && !active && unreadable === 0) return null
  return (
    <div className={className}>
      {comparison}
      {error ? <Banner tone="danger">{error.message}</Banner> : null}
      {build.errorMessage ? <Banner tone="danger">{build.errorMessage}</Banner> : null}
      {unreadable > 0 ? (
        <Banner tone="danger">
          {unreadable === 1
            ? "1 screenshot couldn't be read"
            : `${unreadable} screenshots couldn't be read`}
          , so this build can't pass. Upload it again with valid PNGs.
        </Banner>
      ) : null}
      {active ? (
        <Banner tone="info">Processing screenshots. This page updates when it's done.</Banner>
      ) : null}
    </div>
  )
}

export namespace BuildNotices {
  export interface Props {
    data: Build.Detail
    /** Why the last decision wasn't saved. */
    error?: Error | null
    className?: string | undefined
  }
}

/**
 * A banner where the comparison needs a warning: the first build (nothing to compare with) or a
 * fallback baseline. A normal comparison says nothing here; the Details tab names it.
 */
function baselineBanner({ build, baseline }: Build.Detail) {
  if (isActive(build.status) || build.status === 'expired') return null
  if (!baseline) {
    // Only the project's very first build is "the first build"; a later one with nothing to
    // compare against has no approved baseline yet.
    return (
      <Banner tone="info">
        {build.number === 1
          ? "This is the first build, so every screenshot is new. Later builds are compared with it once it's approved."
          : "There's no approved baseline to compare with yet, so every screenshot shows as new. Later builds are compared with this one once it's approved."}
      </Banner>
    )
  }
  if (build.baselineSource !== 'fallback') return null
  return (
    <Banner tone="warning">
      Compared with build #{baseline.number} on {baseline.branch ?? 'an unknown branch'} (
      <Text variant="mono" title={baseline.commitSha}>
        {baseline.commitSha.slice(0, 7)}
      </Text>
      ), the latest on the default branch, because this build's git history wasn't available.
      Changes merged since this branch was created may show up here. Fetch more history in CI (for
      example <code>fetch-depth: 0</code>) for an exact comparison.
    </Banner>
  )
}
