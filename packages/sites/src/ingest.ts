import { createHash } from 'node:crypto'
import { once } from 'node:events'
import type { Readable } from 'node:stream'
import { createGunzip } from 'node:zlib'

import { type EntryData, Parser } from 'tar'

import { contentTypeFor } from './mime.ts'
import { safeEntryPath, UnsafePathError } from './paths.ts'

/**
 * Reading an uploaded site tarball (PLAN §7.6). The archive is untrusted input, so only regular
 * files and directories are accepted: a symlink, hard link, device or FIFO anywhere rejects the
 * whole upload, as does any path that isn't plainly inside the site (see `safeEntryPath`), a
 * duplicate path, or more files or bytes than the limits allow.
 *
 * The archive is inflated here, a small piece at a time and no faster than it is read, so the limits
 * hold for the whole archive.
 */

export class IngestError extends Error {
  readonly code:
    | 'unsafe-entry'
    | 'unsafe-path'
    | 'too-large'
    | 'too-many-files'
    | 'bomb'
    | 'invalid'
    | 'duplicate'
  constructor(code: IngestError['code'], message: string) {
    super(message)
    this.name = 'IngestError'
    this.code = code
  }
}

export namespace ingestTarball {
  export interface File {
    path: string
    sha256: string
    size: number
    contentType: string
  }

  export interface Options {
    /** Most uncompressed bytes in the whole site. */
    maxBytes: number
    /** Most files. Default 20,000. */
    maxFiles?: number
    /** Largest single file. Default `maxBytes`. */
    maxFileBytes?: number
    /** Most uncompressed bytes per compressed byte: a zip-bomb guard. Default 100. */
    maxRatio?: number
    /** Called once per file with its bytes, which hash to `sha256`. Store them. */
    store(file: ingestTarball.File, content: Buffer): Promise<void>
  }
}

/** What gzip data starts with; no path in a tar archive does. */
const GZIP_FIRST_BYTE = 0x1f

/** Room for headers and padding: this much per file the archive may have. */
const HEADER_BYTES_PER_FILE = 2048

/** Below this, an archive may expand by any factor: headers of many small files compress well. */
const EXPANSION_FLOOR_BYTES = 32 * 1024 * 1024

/** Whether the stream is gzip data, judged by its first byte, which stays in the stream. */
async function isGzip(input: Readable): Promise<boolean> {
  for (;;) {
    const chunk: unknown = input.read()
    if (Buffer.isBuffer(chunk) && chunk.length > 0) {
      input.unshift(chunk)
      return chunk[0] === GZIP_FIRST_BYTE
    }
    if (input.readableEnded || input.destroyed) return false
    const settled = new AbortController()
    const { signal } = settled
    try {
      // oxlint-disable-next-line no-await-in-loop -- waits for the first bytes to arrive
      await Promise.race([
        once(input, 'readable', { signal }),
        once(input, 'end', { signal }),
        once(input, 'close', { signal }),
      ])
    } finally {
      settled.abort()
    }
  }
}

/** The tar stream of an upload, inflated if it is gzip data and held to the limits as it is read. */
async function* inflate(
  input: Readable,
  limits: { maxBytes: number; maxFiles: number; maxRatio: number },
  count: { compressed: number },
): AsyncGenerator<Buffer> {
  // Its errors reach the reader below; this only keeps one that comes later from being unhandled.
  input.on('error', () => {})
  const gunzip = (await isGzip(input)) ? createGunzip() : undefined
  if (!gunzip) {
    for await (const chunk of chunksOf(input)) {
      count.compressed += chunk.length
      yield chunk
    }
    return
  }
  let inputError: Error | undefined
  input.on('error', (err) => {
    inputError = err
    gunzip.destroy(err)
  })
  input.on('close', () => {
    if (!input.readableEnded) gunzip.destroy(new Error('the upload was cut short'))
  })
  input.on('data', (chunk: Buffer) => {
    count.compressed += chunk.length
  })
  input.pipe(gunzip)
  let inflated = 0
  try {
    for await (const chunk of chunksOf(gunzip)) {
      if (inflated === 0 && chunk[0] === GZIP_FIRST_BYTE) {
        throw new IngestError('invalid', 'The archive is compressed twice')
      }
      inflated += chunk.length
      if (inflated > limits.maxBytes + limits.maxFiles * HEADER_BYTES_PER_FILE) {
        throw new IngestError('too-large', `The site is larger than ${limits.maxBytes} bytes`)
      }
      if (inflated > EXPANSION_FLOOR_BYTES && inflated > count.compressed * limits.maxRatio) {
        throw new IngestError('bomb', 'The archive expands far more than a real site would')
      }
      yield chunk
    }
  } catch (err) {
    if (err instanceof IngestError || err === inputError) throw err
    throw unreadable(err)
  } finally {
    input.unpipe(gunzip)
    gunzip.destroy()
  }
}

/** The chunks of a stream, which stays open when the reader stops early. */
const chunksOf = (stream: Readable): AsyncIterable<Buffer> =>
  stream.iterator({ destroyOnReturn: false })

const unreadable = (err: unknown) =>
  new IngestError(
    'invalid',
    `Not a readable tar archive: ${err instanceof Error ? err.message : String(err)}`,
  )

/** The path of an entry to store, or undefined for a directory. Throws for anything not accepted. */
function acceptedPath(entry: EntryData): string | undefined {
  try {
    if (entry.type === 'Directory') {
      // Directories still have to be inside the site, even though nothing is stored for them.
      const path = entry.path.replace(/\/+$/, '')
      if (path !== '.' && path !== '') safeEntryPath(entry.path)
      return undefined
    }
    if (entry.type !== 'File' && entry.type !== 'OldFile' && entry.type !== 'ContiguousFile') {
      throw new IngestError(
        'unsafe-entry',
        `"${entry.path}" is a ${entry.type}: only regular files and directories are accepted`,
      )
    }
    return safeEntryPath(entry.path)
  } catch (err) {
    if (err instanceof UnsafePathError) throw new IngestError('unsafe-path', err.message)
    throw err
  }
}

export async function ingestTarball(
  input: Readable,
  options: ingestTarball.Options,
): Promise<ingestTarball.File[]> {
  const pending: Promise<void>[] = []
  try {
    const result = await readFiles(input, options, pending)
    await Promise.all(pending)
    return result
  } catch (err) {
    // Read the rest of the upload without inflating it, so the client gets its answer.
    input.resume()
    await Promise.allSettled(pending)
    throw err
  }
}

/** Reads the archive's files and starts storing each; `pending` collects the stores. */
async function readFiles(
  input: Readable,
  options: ingestTarball.Options,
  pending: Promise<void>[],
): Promise<ingestTarball.File[]> {
  const { maxBytes, maxFiles = 20_000, maxFileBytes = maxBytes, maxRatio = 100 } = options
  const seen = new Set<string>()
  const result: ingestTarball.File[] = []
  const count = { compressed: 0 }
  let total = 0
  let current: { path: string; size: number; chunks: Uint8Array[] } | undefined

  const parser = new Parser({
    onwarn: (code, message) => {
      if (code === 'TAR_BAD_ARCHIVE' || code === 'TAR_ENTRY_INVALID') throw unreadable(message)
    },
  })

  const open = (entry: EntryData) => {
    const path = acceptedPath(entry)
    if (path === undefined) return
    if (seen.has(path)) {
      throw new IngestError('duplicate', `"${path}" appears twice in the archive`)
    }
    seen.add(path)
    if (seen.size > maxFiles) {
      throw new IngestError('too-many-files', `More than ${maxFiles} files`)
    }
    if (entry.size > maxFileBytes) {
      throw new IngestError('too-large', `"${path}" is larger than ${maxFileBytes} bytes`)
    }
    current = { path, size: 0, chunks: [] }
  }

  const append = (data: Uint8Array) => {
    if (!current) return
    current.size += data.length
    total += data.length
    if (total > maxBytes) {
      throw new IngestError('too-large', `The site is larger than ${maxBytes} bytes`)
    }
    if (current.size > maxFileBytes) {
      throw new IngestError('too-large', `"${current.path}" is larger than ${maxFileBytes} bytes`)
    }
    // Mostly-zero archives expand enormously from a few bytes: judge the ratio as we go.
    if (total > 1024 * 1024 && total > Math.max(count.compressed, 1) * maxRatio) {
      throw new IngestError('bomb', 'The archive expands far more than a real site would')
    }
    current.chunks.push(data)
  }

  const close = () => {
    if (!current) return
    const { path, chunks } = current
    current = undefined
    const content = Buffer.concat(chunks)
    const file: ingestTarball.File = {
      path,
      sha256: createHash('sha256').update(content).digest('hex'),
      size: content.length,
      contentType: contentTypeFor(path),
    }
    result.push(file)
    pending.push(options.store(file, content))
  }

  /** Handles what the input so far holds. */
  const drain = () => {
    for (let event = nextEvent(parser); event; event = nextEvent(parser)) {
      if (event.type === 'entry') open(event.entry)
      else if (event.type === 'body') append(event.data)
      else if (event.type === 'entryEnd') close()
    }
  }

  for await (const chunk of inflate(input, { maxBytes, maxFiles, maxRatio }, count)) {
    parser.push(chunk)
    drain()
  }
  parser.end()
  drain()
  return result
}

function nextEvent(parser: Parser) {
  try {
    return parser.next()
  } catch (err) {
    throw err instanceof IngestError ? err : unreadable(err)
  }
}
