import { ConflictError } from '@circi/core'

export { assertFound, ConflictError, ForbiddenError, NotFoundError } from '@circi/core'

/** A build that can't be compared again because its upload never finished. */
export class UploadIncompleteError extends ConflictError {
  constructor(buildNumber: number) {
    super(
      `Build #${buildNumber} can't be re-run: its upload never finished, so some of its screenshots are missing. Run the CI job again to upload them.`,
    )
  }
}

/** Postgres SQLSTATE, whether the driver error is thrown directly or wrapped by drizzle. */
export function pgErrorCode(err: unknown): string | undefined {
  let current: unknown = err
  for (let depth = 0; depth < 5 && current; depth++) {
    const code = (current as { code?: unknown }).code
    if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code
    current = (current as { cause?: unknown }).cause
  }
  return undefined
}

export const isUniqueViolation = (err: unknown) => pgErrorCode(err) === '23505'
export const isForeignKeyViolation = (err: unknown) => pgErrorCode(err) === '23503'
