import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { circiTokensCss } from '@circi/ui/tokens-css'
import react from '@vitejs/plugin-react'
import { build, defineConfig, type Plugin } from 'vite'

import { fontPreloadTags } from './scripts/font-preload.ts'
import { nextStyles } from './scripts/next-styles.ts'
import { type BuiltFile, precacheEntries } from './src/sw/precache.ts'

// The dev server proxies everything that isn't the dashboard to a CirCI server: :3000 (pnpm circi
// all), or the one `pnpm dev` at the repository root starts (CIRCI_DEV_API_URL). Not only `/api`:
// with local-disk storage, CI uploads go to PUBLIC_URL/v1/files, and PUBLIC_URL is this server.
const api = process.env.CIRCI_DEV_API_URL ?? 'http://localhost:3000'
const serverPaths = ['/api', '/v1', '/webhooks', '/healthz', '/readyz', '/internal']
// One identifier per build: the stored query cache and the service worker's precache list both
// belong to it. CIRCI_BUILD_ID lets a release pin it.
const buildId = process.env.CIRCI_BUILD_ID ?? Date.now().toString(36)

/**
 * Builds the service worker (`src/sw/sw.ts`) as `dist/sw.js`: a classic script at the root, so
 * its scope is the whole app, with a stable name (the browser checks that exact file for a new
 * version) and none of the page's chunks. The list of hashed files to fetch ahead (the manifest,
 * from `src/sw/precache.ts`) is written into it, so a new build is a new worker. Not run in
 * `vite dev`, where the app registers none.
 */
function serviceWorker(): Plugin {
  let manifest: string[] = []
  let outDir = fileURLToPath(new URL('dist', import.meta.url))
  return {
    name: 'circi-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    generateBundle(_options, bundle) {
      const files: BuiltFile[] = Object.values(bundle).map((item) =>
        item.type === 'chunk'
          ? { fileName: item.fileName, name: item.name, moduleIds: item.moduleIds }
          : { fileName: item.fileName },
      )
      manifest = precacheEntries(files)
    },
    async closeBundle() {
      await build({
        configFile: false,
        logLevel: 'warn',
        publicDir: false,
        define: {
          CIRCI_PRECACHE: JSON.stringify(manifest),
          CIRCI_BUILD_ID: JSON.stringify(buildId),
        },
        build: {
          outDir,
          emptyOutDir: false,
          copyPublicDir: false,
          rolldownOptions: {
            input: fileURLToPath(new URL('src/sw/sw.ts', import.meta.url)),
            output: { format: 'iife', entryFileNames: 'sw.js', codeSplitting: false },
          },
        },
      })
    },
  }
}

/** Preloads Inter's Latin font in the built page; its hashed name comes from the build (nothing in dev). */
function fontPreload(): Plugin {
  return {
    name: 'circi-font-preload',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (_html, ctx) => fontPreloadTags(Object.keys(ctx.bundle ?? {})),
    },
  }
}

/**
 * The Lucide icon files the app draws statically: the names `@circi/ui`'s `icons.ts` imports from
 * `lucide-react`, mapped to their `dist/esm/icons/<kebab>.mjs` through Lucide's own index (which
 * lists every alias). The project icon picker's ~1,700 icons load one by one through
 * `lucide-react/dynamic`; some of them are the same files, which is fine (they join the group).
 */
function staticLucideIconFiles(list: string): Set<string> {
  const ui = new URL('../../packages/ui/', import.meta.url)
  const source = readFileSync(new URL(`src/${list}`, ui), 'utf8')
  const names = new Set<string>()
  for (const [, imported] of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*'lucide-react'/g)) {
    for (const part of imported!.split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0]
      if (name && !name.startsWith('type ')) names.add(name)
    }
  }
  const lucide = dirname(
    createRequire(new URL('package.json', ui)).resolve('lucide-react/package.json'),
  )
  const index = readFileSync(join(lucide, 'dist/esm/lucide-react.mjs'), 'utf8')
  const files = new Set<string>()
  for (const [, exports, file] of index.matchAll(/export \{([^}]*)\} from '\.\/icons\/([^']+)'/g)) {
    if (
      exports!.split(',').some((e) =>
        names.has(
          e
            .trim()
            .split(/\s+as\s+/)
            .pop()!,
        ),
      )
    )
      files.add(file!)
  }
  return files
}

const staticIcons = staticLucideIconFiles('icons.ts')
const nextIcons = staticLucideIconFiles('next-icons.ts')
const lucideIcon = /lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]([^\\/]+)$/

export default defineConfig({
  define: { CIRCI_BUILD_ID: JSON.stringify(buildId) },
  plugins: [circiTokensCss(), react(), fontPreload(), nextStyles(), serviceWorker()],
  resolve: {
    // `vite build` picks the `production` condition and would resolve @circi/ui to its dist (JS
    // without the compiled styles: the web CSS shrinks from 55 kB to 21 kB). Pin the source so dev
    // and build are the same and Vite compiles the CSS modules.
    // An exact match: `@circi/ui/utilities.module.css` (composed by the CSS modules) resolves
    // through the package's `exports`.
    alias: [
      {
        find: /^@circi\/ui$/,
        replacement: fileURLToPath(new URL('../../packages/ui/src/index.ts', import.meta.url)),
      },
    ],
  },
  // @circi/ui's CSS modules are compiled here (the `@circi/source` condition resolves its source).
  server: {
    proxy: Object.fromEntries(serverPaths.map((path) => [path, api])),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The largest chunk is React DOM (~220 kB); anything bigger means a split regressed.
    chunkSizeWarningLimit: 250,
    modulePreload: {
      // ProjectGlyph's ~1,700 icon imports would each list their dependencies (Lucide's shared
      // helpers, already loaded) in a preload table that was most of that chunk's weight; an icon is
      // one small file, so there is nothing to preload.
      resolveDependencies: (filename, deps, { hostId }) =>
        /ProjectGlyph/.test(hostId) ? [] : deps,
    },
    rolldownOptions: {
      output: {
        codeSplitting: {
          // Libraries every page needs get their own long-lived chunks, so app changes don't
          // invalidate them in browsers' caches. Everything else splits per page.
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'tanstack', test: /node_modules[\\/]@tanstack[\\/]/ },
            // The ~90 icons the app draws statically would be one tiny file each; the picker's
            // per-icon dynamic imports stay separate files.
            {
              name: 'icons',
              test: (id) => {
                const file = lucideIcon.exec(id)?.[1]
                return file !== undefined && staticIcons.has(file)
              },
            },
            // The next design's own: only its shell and pages load them.
            {
              name: 'next-icons',
              test: (id) => {
                const file = lucideIcon.exec(id)?.[1]
                return file !== undefined && nextIcons.has(file)
              },
            },
            // The small design-system parts the shell and nearly every page draw: each would be
            // its own script and stylesheet pair, shared between the shell and the pages.
            {
              name: 'ui-common',
              test: /packages[\\/]ui[\\/]src[\\/](Badge|Banner|ConfirmDialog|Dialog|Kbd|Link|Menu|SegmentedControl|StatusIcon|TabList|Text|TextField|Toast)\.(tsx|module\.css)$/,
            },
            // What index.html loads, whatever lazy code shares with it. Without these two, each new
            // lazy chunk (the next design's shell was one) splits the first load into more files and
            // pulls Base UI parts into it that only the lazy chunk needs.
            {
              name: 'base-ui-first',
              test: /node_modules[\\/]@base-ui[\\/]/,
              tags: ['$initial'],
            },
            {
              name: 'first',
              test: /(apps[\\/]web|packages[\\/]ui)[\\/]src[\\/]/,
              tags: ['$initial'],
            },
            {
              name: 'base-ui',
              test: /node_modules[\\/]@base-ui[\\/]/,
              entriesAware: true,
              entriesAwareMergeThreshold: 60_000,
            },
          ],
        },
      },
    },
  },
})
