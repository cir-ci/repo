import { defineConfig } from 'vitest/config'

import { circi } from '../../../../../src/index.ts'
import { browserTest } from '../../browser-test.ts'

/** A package with the plugin in its own config, run on its own or as a project of the root's. */
export default defineConfig({
  plugins: [circi({ name: process.env['FIXTURE_NAME_A'] ?? 'vitest' })],
  test: { name: 'a', ...browserTest() },
})
