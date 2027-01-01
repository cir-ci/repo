import { createHash, randomBytes } from 'node:crypto'
import { Readable } from 'node:stream'
import { gzipSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import { ingestTarball } from '#src/index.ts'

import { makeTar, makeTarGz, type TarEntry } from './support/tar-helper.ts'

async function ingest(
  entries: TarEntry[],
  over: Partial<Parameters<typeof ingestTarball>[1]> = {},
) {
  const stored = new Map<string, Buffer>()
  const files = await ingestTarball(Readable.from([makeTarGz(entries)]), {
    maxBytes: 10 * 1024 * 1024,
    store: async (f: ingestTarball.File, content: Buffer) => void stored.set(f.sha256, content),
    ...over,
  })
  return { files, stored }
}

const failure = (entries: TarEntry[], over = {}) => ingest(entries, over).catch((e: unknown) => e)

/** The paths in an archive of at most 10,000 bytes. */
const read = async (input: Readable) =>
  (await ingestTarball(input, { maxBytes: 10_000, store: async () => {} })).map((f) => f.path)

/** A PAX header with one comment: `<length> comment=<text>\n`, the length counting itself. */
const comment = (text: string) => {
  const rest = ` comment=${text}\n`
  const digits = String(rest.length + String(rest.length).length).length
  return `${rest.length + digits}${rest}`
}

describe('ingestTarball', () => {
  it('reads a site: paths, hashes, sizes and content types, storing each file once', async () => {
    const { files, stored } = await ingest([
      { name: './', type: '5' },
      { name: './index.html', content: '<h1>hi</h1>' },
      { name: 'assets/', type: '5' },
      { name: 'assets/app.js', content: 'console.log(1)' },
      { name: 'assets/copy.js', content: 'console.log(1)' },
    ])
    expect(files.map((f) => f.path).toSorted((a, b) => a.localeCompare(b))).toEqual([
      'assets/app.js',
      'assets/copy.js',
      'index.html',
    ])
    const index = files.find((f) => f.path === 'index.html')
    expect(index).toMatchObject({
      sha256: createHash('sha256').update('<h1>hi</h1>').digest('hex'),
      size: 11,
      contentType: 'text/html; charset=utf-8',
    })
    expect(stored.size).toBe(2) // two identical files, one blob
    expect(files.find((f) => f.path === 'assets/app.js')?.contentType).toContain('javascript')
  })

  it.each([
    ['a symlink', { name: 'link', type: '2', linkname: '/etc/passwd' }],
    ['a hard link', { name: 'hard', type: '1', linkname: 'index.html' }],
    ['a device', { name: 'dev', type: '3' }],
    ['a FIFO', { name: 'pipe', type: '6' }],
    ['an entry that is no file', { name: 'label', type: 'V' }],
  ] as const)('rejects the whole upload for %s', async (_what, entry) => {
    expect(await failure([{ name: 'index.html', content: 'ok' }, entry])).toMatchObject({
      name: 'IngestError',
      code: 'unsafe-entry',
    })
  })

  it.each([
    '../escape.html',
    'a/../../escape.html',
    '/abs/path.html',
    'a\\b.html',
    '_circi/nav.js',
    './_circi/evil.js',
  ])('rejects the path %j', async (name) => {
    expect(await failure([{ name, content: 'x' }])).toMatchObject({
      name: 'IngestError',
      code: 'unsafe-path',
    })
  })

  it('rejects a directory entry that leaves the site', async () => {
    expect(await failure([{ name: '../outside/', type: '5' }])).toMatchObject({
      name: 'IngestError',
      code: 'unsafe-path',
    })
  })

  it('rejects the same path twice', async () => {
    const err = await failure([
      { name: 'a.html', content: '1' },
      { name: './a.html', content: '2' },
    ])
    expect(err).toMatchObject({ name: 'IngestError', code: 'duplicate' })
  })

  it('rejects too many files', async () => {
    const err = await failure(
      [
        { name: 'a', content: '1' },
        { name: 'b', content: '2' },
        { name: 'c', content: '3' },
      ],
      { maxFiles: 2 },
    )
    expect(err).toMatchObject({ name: 'IngestError', code: 'too-many-files' })
  })

  it('rejects a file, or a whole site, that is too big', async () => {
    const bigFile = await failure([{ name: 'big.bin', content: Buffer.alloc(2000) }], {
      maxFileBytes: 1000,
    })
    expect(bigFile).toMatchObject({ name: 'IngestError', code: 'too-large' })
    const bigSite = await failure(
      [
        { name: 'a.bin', content: Buffer.alloc(800) },
        { name: 'b.bin', content: Buffer.alloc(800) },
      ],
      { maxBytes: 1500 },
    )
    expect(bigSite).toMatchObject({ name: 'IngestError', code: 'too-large' })
  })

  it('stops a compression bomb before it fills memory', async () => {
    // 60 MB of zeros compresses to a few KB: far beyond the allowed expansion.
    const err = await failure([{ name: 'zeros.bin', content: Buffer.alloc(60 * 1024 * 1024) }], {
      maxBytes: 200 * 1024 * 1024,
    })
    expect(err).toMatchObject({ name: 'IngestError', code: 'bomb' })
  })

  it('holds the limits for the whole archive', async () => {
    // Half a megabyte that inflates to 100: none of it is the content of a file.
    const headers: TarEntry[] = Array.from({ length: 100 }, () => ({
      name: 'headers',
      type: 'g',
      content: comment(randomBytes(5 * 1024).toString('hex') + 'a'.repeat(1000 * 1024)),
    }))
    const entries = [...headers, { name: 'index.html', content: 'hi' }]
    expect(await failure(entries, { maxBytes: 200 * 1024 * 1024 })).toMatchObject({
      name: 'IngestError',
      code: 'bomb',
    })
    expect(await failure(entries, { maxBytes: 1024 * 1024, maxFiles: 1000 })).toMatchObject({
      name: 'IngestError',
      code: 'too-large',
    })
  })

  it('reads an archive that arrives byte by byte, and one that is not compressed', async () => {
    const site: TarEntry[] = [{ name: 'index.html', content: 'hi' }]
    const bytes = [...makeTarGz(site)].map((byte) => Buffer.from([byte]))
    expect(await read(Readable.from(bytes))).toEqual(['index.html'])
    expect(await read(Readable.from([makeTar(site)]))).toEqual(['index.html'])
  })

  it('refuses an archive with a damaged entry', async () => {
    const site = makeTar([
      { name: 'a.html', content: 'a' },
      { name: 'b.html', content: 'b' },
    ])
    site[1024] = (site[1024] ?? 0) + 1
    await expect(read(Readable.from([site]))).rejects.toMatchObject({ code: 'invalid' })
  })

  it('refuses an archive that is compressed twice or cut short', async () => {
    const whole = makeTarGz([{ name: 'a.bin', content: randomBytes(5000) }])
    await expect(read(Readable.from([gzipSync(whole)]))).rejects.toMatchObject({ code: 'invalid' })
    await expect(read(Readable.from([whole.subarray(0, 2000)]))).rejects.toMatchObject({
      code: 'invalid',
    })
  })

  it('yields no files for something that is not an archive', async () => {
    const out = await ingestTarball(
      Readable.from([Buffer.from('definitely not a tarball, just text')]),
      {
        maxBytes: 1024,
        store: async () => {},
      },
    ).catch((e: unknown) => e)
    expect(Array.isArray(out) ? out : []).toEqual([])
  })
})
