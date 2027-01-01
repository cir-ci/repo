import {
  DEFAULT_RETRY_BACKOFF,
  OUTAGE_MAX_ATTEMPTS,
  retryDelayMs,
  type RetryBackoff,
} from '@circi/core'
import { and, desc, eq, gte, inArray, lt, notExists, sql } from 'drizzle-orm'

import { builds, jobs } from '#schema/index.ts'
import type { Database } from '#src/client.ts'
import type { Job } from '#src/types.ts'

/** The Postgres job queue (PLAN §2): enqueue, claim with SKIP LOCKED, finish or retry. */

export const QUEUES = {
  /** Resolve the baseline, diff every screenshot, finish the build (PLAN §7.3). */
  processBuild: 'process-build',
  /** Send one outgoing webhook delivery (PLAN §7.4). */
  webhook: 'webhook',
  /** Email one person about one notification (only when the instance has SMTP). */
  notificationEmail: 'notification-email',
  /** Hand one domain event to one integration (Slack message…); see `queueIntegrationEvent`. */
  integrationEvent: 'integration-event',
} as const

/** The Postgres channel a worker LISTENs on; the payload is the queue name. */
export const JOBS_CHANNEL = 'circi_jobs'

/**
 * Sends `NOTIFY circi_jobs, '<queue>'`. Postgres delivers a notification when the surrounding
 * transaction commits (and drops it on rollback), so a worker is woken exactly when the job
 * becomes visible: the transactional-outbox guarantee is kept.
 */
export async function notifyJobs(db: Database, queue: string): Promise<void> {
  await db.execute(sql`select pg_notify(${JOBS_CHANNEL}, ${queue})`)
}

export async function enqueueJob(
  db: Database,
  input: {
    queue: string
    payload: Record<string, unknown>
    /** At most one pending or running job per key; a duplicate enqueue is a no-op. */
    dedupeKey?: string
    runAt?: Date
    maxAttempts?: number
  },
): Promise<void> {
  await db
    .insert(jobs)
    .values({
      queue: input.queue,
      payload: input.payload,
      dedupeKey: input.dedupeKey ?? null,
      ...(input.runAt ? { runAt: input.runAt } : {}),
      ...(input.maxAttempts ? { maxAttempts: input.maxAttempts } : {}),
    })
    .onConflictDoNothing()
  // A job that is not due yet (a delayed run) wakes the workers too: each looks for work, finds
  // none due, and sleeps until the earliest pending `run_at` (`msUntilNextJob`), not a whole poll.
  await notifyJobs(db, input.queue)
}

/**
 * Milliseconds, by the database's clock, until the earliest pending job of `queues` is due: 0 when
 * one is due already, undefined when none is pending. An idle worker sleeps until then instead of
 * for a whole poll interval, so a retry or a delayed job queued by another process starts at its
 * time, not at the next poll.
 */
export async function msUntilNextJob(
  db: Database,
  queues: string | readonly string[],
): Promise<number | undefined> {
  const list = typeof queues === 'string' ? [queues] : [...queues]
  if (list.length === 0) return undefined
  const [row] = await db
    .select({ ms: sql<string | null>`extract(epoch from (min(${jobs.runAt}) - now())) * 1000` })
    .from(jobs)
    .where(and(inArray(jobs.queue, list), eq(jobs.status, 'pending')))
  if (row?.ms === null || row?.ms === undefined) return undefined
  return Math.max(0, Math.ceil(Number(row.ms)))
}

/**
 * Claims the next due job of any of `queues` in ONE statement (`FOR UPDATE SKIP LOCKED`, so several
 * workers and lanes can poll without taking the same job). The queues are in priority order: the
 * job of an earlier queue wins, then the one due first. A running job whose lock expired (its
 * worker died or stalled) is due again, unless it has used all its attempts: that one is never
 * claimed, `failExpiredJobs` fails it.
 *
 * `attempts` is the claim number and the fence: every claim increments it, so a handler that kept
 * running past its lease holds a number that no longer matches the row, and `completeJob`,
 * `failJob` and `extendLease` ignore it. No lease column is needed.
 */
export async function claimJob(
  db: Database,
  queues: string | readonly string[],
  lockSeconds: number,
): Promise<Job | undefined> {
  const list = typeof queues === 'string' ? [queues] : [...queues]
  if (list.length === 0) return undefined
  const queueArray = sql`array[${sql.join(
    list.map((q) => sql`${q}`),
    sql`, `,
  )}]::text[]`
  const [job] = await db
    .update(jobs)
    .set({
      status: 'running',
      attempts: sql`${jobs.attempts} + 1`,
      lockedUntil: sql`now() + make_interval(secs => ${lockSeconds})`,
    })
    .where(
      eq(
        jobs.id,
        sql`(select c.id from ${jobs} c
          where c.queue = any(${queueArray})
            and ((c.status = 'pending' and c.run_at <= now())
              or (c.status = 'running' and c.locked_until < now() and c.attempts < c.max_attempts))
          order by array_position(${queueArray}, c.queue), c.run_at, c.id
          limit 1
          for update skip locked)`,
      ),
    )
    .returning()
  return job
}

/**
 * Fails the running jobs whose lease expired with every attempt used: a job that kills its
 * worker every time (out of memory, a crash) would otherwise be claimed again for ever, or sit
 * running for ever, and its give-up step would never run. Resolves to the jobs it failed (so the
 * caller can run each one's give-up); a job whose lease is alive is never touched.
 */
export async function failExpiredJobs(db: Database, queues?: readonly string[]): Promise<Job[]> {
  if (queues?.length === 0) return []
  return db
    .update(jobs)
    .set({
      status: 'failed',
      finishedAt: new Date(),
      lockedUntil: null,
      lastError: 'lease expired too many times',
    })
    .where(
      and(
        eq(jobs.status, 'running'),
        lt(jobs.lockedUntil, sql`now()`),
        gte(jobs.attempts, jobs.maxAttempts),
        queues ? inArray(jobs.queue, [...queues]) : undefined,
      ),
    )
    .returning()
}

/** The id of the build a `process-build` job is for. */
const buildIdOfJob = sql<string>`${jobs.payload} ->> 'buildId'`

/**
 * Builds that are `processing` though no pending or running job will finish them: the job failed for
 * good and the worker died before it could fail the build too. `error` is what the build's last
 * job said, when it is still kept.
 */
export async function listAbandonedBuilds(
  db: Database,
): Promise<{ buildId: string; error: string | null }[]> {
  const abandoned = await db
    .select({ id: builds.id })
    .from(builds)
    .where(
      and(
        eq(builds.status, 'processing'),
        notExists(
          db
            .select({ one: sql`1` })
            .from(jobs)
            .where(
              and(
                eq(jobs.queue, QUEUES.processBuild),
                inArray(jobs.status, ['pending', 'running']),
                sql`${buildIdOfJob} = ${builds.id}::text`,
              ),
            ),
        ),
      ),
    )
  return Promise.all(
    abandoned.map(async ({ id }) => {
      const [last] = await db
        .select({ error: jobs.lastError })
        .from(jobs)
        .where(and(eq(jobs.queue, QUEUES.processBuild), sql`${buildIdOfJob} = ${id}`))
        .orderBy(desc(jobs.id))
        .limit(1)
      return { buildId: id, error: last?.error ?? null }
    }),
  )
}

/** The claim a job was handed out under: its id and claim number (`attempts`). */
type Claim = Pick<Job, 'id' | 'attempts'>

const holds = (claim: Claim) =>
  and(eq(jobs.id, claim.id), eq(jobs.status, 'running'), eq(jobs.attempts, claim.attempts))

/**
 * Marks a claimed job done. Resolves to false (and changes nothing) when the claim was lost: the
 * lease expired and the job was claimed again, so the outcome belongs to the newer claim.
 */
export async function completeJob(db: Database, claim: Claim): Promise<boolean> {
  const rows = await db
    .update(jobs)
    .set({ status: 'done', finishedAt: new Date(), lockedUntil: null, lastError: null })
    .where(holds(claim))
    .returning({ id: jobs.id })
  return rows.length > 0
}

/**
 * Pushes a held job's lock `lockSeconds` ahead (the worker's heartbeat while a handler runs).
 * Resolves to false when the claim was lost: stop working on it.
 */
export async function extendLease(
  db: Database,
  claim: Claim,
  lockSeconds: number,
): Promise<boolean> {
  const rows = await db
    .update(jobs)
    .set({ lockedUntil: sql`now() + make_interval(secs => ${lockSeconds})` })
    .where(holds(claim))
    .returning({ id: jobs.id })
  return rows.length > 0
}

/**
 * Puts a held job back to run in `delayMs`, without using up an attempt: it couldn't start because
 * something it needs exclusively is in use. False when the claim was lost.
 */
export async function deferJob(db: Database, job: Job, delayMs: number): Promise<boolean> {
  const rows = await db
    .update(jobs)
    .set({
      status: 'pending',
      runAt: sql`now() + make_interval(secs => ${delayMs / 1000})`,
      lockedUntil: null,
      maxAttempts: job.maxAttempts + 1,
      deferrals: job.deferrals + 1,
    })
    .where(holds(job))
    .returning({ id: jobs.id })
  return rows.length > 0
}

/**
 * Records a failure of a held claim. Retries with exponential backoff (2s, 4s, 8s, ... capped at
 * 5 min by default) until `max_attempts`, then marks the job `failed`. Resolves to `retried`,
 * `failed`, or `lost` (the claim had been taken over: nothing is written).
 *
 * With `outage` (something the job needs is down) the failure doesn't use up one of the job's
 * attempts, up to `OUTAGE_MAX_ATTEMPTS` in all: `max_attempts` moves along with it. A job that kills
 * its worker or fails on its own still ends after the attempts it was queued with.
 */
export async function failJob(
  db: Database,
  job: Job,
  error: string,
  backoff: RetryBackoff = DEFAULT_RETRY_BACKOFF,
  options: failJob.Options = {},
): Promise<'retried' | 'failed' | 'lost'> {
  const maxAttempts = options.outage
    ? Math.max(job.maxAttempts, Math.min(OUTAGE_MAX_ATTEMPTS + job.deferrals, job.maxAttempts + 1))
    : job.maxAttempts
  const retry = job.attempts < maxAttempts
  const backoffMs = Math.max(
    options.minDelayMs ?? 0,
    retryDelayMs(job.attempts - job.deferrals, backoff),
  )
  const rows = await db
    .update(jobs)
    .set(
      retry
        ? {
            status: 'pending',
            maxAttempts,
            runAt: new Date(Date.now() + backoffMs),
            lockedUntil: null,
            lastError: error.slice(0, 4000),
          }
        : {
            status: 'failed',
            finishedAt: new Date(),
            lockedUntil: null,
            lastError: error.slice(0, 4000),
          },
    )
    .where(holds(job))
    .returning({ id: jobs.id })
  if (rows.length === 0) return 'lost'
  // Wake the other workers: one that is idle then sleeps until this retry is due (`msUntilNextJob`).
  if (retry) await notifyJobs(db, job.queue).catch(() => {})
  return retry ? 'retried' : 'failed'
}
export namespace failJob {
  export interface Options {
    /** The failure was an outage of something the job needs: it gets more attempts. */
    outage?: boolean
    /** Wait at least this long (what a host's `Retry-After` asked). */
    minDelayMs?: number
  }
}

/**
 * Deletes up to `limit` done or failed jobs that finished before `before`; resolves to how many
 * went. Call it until it returns less than `limit`. Pending and running jobs are never touched.
 */
export async function deleteFinishedJobs(
  db: Database,
  before: Date,
  limit: number,
): Promise<number> {
  const rows = await db
    .delete(jobs)
    .where(
      inArray(
        jobs.id,
        db
          .select({ id: jobs.id })
          .from(jobs)
          .where(and(inArray(jobs.status, ['done', 'failed']), lt(jobs.finishedAt, before)))
          .limit(limit),
      ),
    )
    .returning({ id: jobs.id })
  return rows.length
}
