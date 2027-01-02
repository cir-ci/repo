/** What is known about a build that failed because shards of its upload never came. */
export interface MissingShards {
  total: number
  /** 1 and up, as `--shard 2/3` counts; empty when the message named none (more than 20). */
  missing: number[]
}

/** Reads the message of a build that timed out (`describeStall` on the server); undefined for any other. */
export function missingShards(message: string | null): MissingShards | undefined {
  const match = /^Timed out waiting for \d+ of (\d+) shard\(s\)(?:: shard ([\d, ]+))?/.exec(
    message ?? '',
  )
  if (!match) return undefined
  return {
    total: Number(match[1]),
    missing: (match[2] ?? '').split(',').map(Number).filter(Boolean),
  }
}

/** "shard 2", "shards 2 and 3", "the missing shards". */
export function shardNames(missing: readonly number[]): string {
  if (missing.length === 0) return 'the missing shards'
  if (missing.length === 1) return `shard ${missing[0]}`
  return `shards ${missing.slice(0, -1).join(', ')} and ${missing.at(-1)}`
}
