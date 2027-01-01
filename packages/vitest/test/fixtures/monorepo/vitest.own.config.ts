import { defineConfig } from 'vitest/config'

import { circi } from '../../../src/index.ts'

/** A monorepo whose packages each have the plugin in their own config. */
export default defineConfig({
  plugins: process.env['FIXTURE_ROOT_WAIT'] ? [circi({ name: 'root', wait: true })] : [],
  test: { projects: ['packages/a', 'packages/b'] },
})
