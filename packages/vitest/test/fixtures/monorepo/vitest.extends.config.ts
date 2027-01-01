import { defineConfig } from 'vitest/config'

import { circi } from '../../../src/index.ts'
import { browserTest } from './browser-test.ts'

/** A monorepo with the plugin at the root, inherited by projects that have a root of their own. */
export default defineConfig({
  plugins: [circi()],
  test: {
    projects: ['a', 'b'].map((name) => ({
      extends: true as const,
      root: `./packages/${name}`,
      test: { name, ...browserTest() },
    })),
  },
})
