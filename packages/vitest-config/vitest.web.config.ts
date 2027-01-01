import { realpathSync } from 'node:fs'
import { join } from 'node:path'

import type { TestProjectInlineConfiguration, ViteUserConfig } from 'vitest/config'

import {
  baseUiDeps,
  chromium,
  components,
  iconDeps,
  reactDeps,
  sourceKeyed,
  viaUi,
} from './browser.ts'
import { browserEnv } from './no-netlink.ts'
import node from './vitest.node.config.ts'

type Plugin = NonNullable<ViteUserConfig['plugins']>[number]

export interface WebOptions {
  /** The package's own plugins: @circi/ui's token plugin, as the real build uses. */
  plugins: ViteUserConfig['plugins']
  /**
   * The visual run (`pnpm test:visual`, VISUAL=1): the `circi()` plugin of the built @circi/vitest
   * and whatever else only that run needs, loaded only then.
   */
  visual?: () => Promise<Plugin[]>
}

/**
 * The dashboard (`apps/web`): its render-free logic tests in Node, and its components in headless
 * Chromium (`web-browser`). `plugins` are the package's own: @circi/ui's token plugin, which fills
 * the token variables into the design system's CSS as the real build does.
 *
 * With VISUAL=1 it is the visual run instead (`web-visual`, `visual/`): the main pages over fixed
 * data, captured by `toMatchScreenshot`. Same browser setup and fixtures as the component tests.
 */
export default async function web(root: string, { plugins, visual }: WebOptions) {
  // The design system's folder, through the dashboard's link to it.
  const uiRoot = realpathSync(join(root, 'node_modules/@circi/ui'))
  // The design system as one pre-bundled module (its CSS modules stay separate imports), with
  // the subpaths the dashboard imports in the same bundle so they share its modules.
  const browserTests = sourceKeyed(
    components(
      'web-browser',
      root,
      [
        ...viaUi([...baseUiDeps, ...iconDeps]),
        ...reactDeps,
        '@tanstack/react-query',
        '@tanstack/react-router',
        '@tanstack/react-virtual',
        'better-auth/client/plugins',
        'better-auth/react',
        'react-dom/client',
        'zustand',
        'zustand/middleware',
      ],
      // Resets fetch, mocks, timers, stores and storage after each test (relative to apps/web).
      ['test/support/setup.ts'],
    ),
    ['@circi/ui', '@circi/ui/theme', '@circi/ui/project-icons', '@circi/ui/lucide-names'],
    [join(uiRoot, 'src')],
  )
  if (process.env['VISUAL']) {
    if (!visual) throw new Error('The visual run needs the `circi()` plugin (`visual`).')
    const config = node(root, { plugins: [plugins, ...(await visual())] })
    const pages: TestProjectInlineConfiguration = {
      ...browserTests,
      test: {
        ...browserTests.test,
        name: 'web-visual',
        include: ['visual/**/*.visual.test.tsx'],
        // A screenshot that only matches the second time is a problem to see, not to hide.
        retry: 0,
        browser: chromium(browserEnv(), true, true),
      },
    }
    return { ...config, test: { ...config.test, projects: [pages] } }
  }
  return node(root, { plugins, projects: [browserTests] })
}
