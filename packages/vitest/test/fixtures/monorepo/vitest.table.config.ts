import { defineConfig } from 'vitest/config'

import { circi, CirciReporter } from '../../../src/index.ts'
import { browserTest } from './browser-test.ts'

/**
 * Every way to set the plugin up, by environment. TABLE_ROOT: `none`, `inherited` (the project extends
 * the root) or `apart` (it doesn't). TABLE_PROJECT and TABLE_REPORTER: a `circi()` of the project's
 * own, a `CirciReporter` of the config's own. `wait` is set in one place, the first of the three there is.
 */
const { TABLE_ROOT = 'none', TABLE_PROJECT, TABLE_REPORTER, TABLE_PROJECT_WAIT } = process.env
const hasRoot = TABLE_ROOT !== 'none'
const waits = (here: boolean) => (here ? { wait: true } : {})
const projectWait = TABLE_PROJECT_WAIT ? { wait: TABLE_PROJECT_WAIT === 'true' } : waits(!hasRoot)

export default defineConfig({
  plugins: hasRoot ? [circi({ name: 'root', wait: true })] : [],
  test: {
    reporters: [
      'default',
      ...(TABLE_REPORTER ? [new CirciReporter(waits(!hasRoot && !TABLE_PROJECT))] : []),
    ],
    projects: [
      {
        extends: TABLE_ROOT === 'inherited',
        root: './packages/a',
        plugins: TABLE_PROJECT ? [circi({ name: 'project', ...projectWait })] : [],
        test: { name: 'a', ...browserTest() },
      },
    ],
  },
})
