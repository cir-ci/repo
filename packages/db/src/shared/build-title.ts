import { sql } from 'drizzle-orm'

import { builds } from '#schema/index.ts'

/** SQL: what a build is called, its pull request's title, else its commit's first line; null when neither is known. */
export const buildTitleSql = sql<string | null>`coalesce(${builds.prTitle}, ${builds.commitTitle})`
