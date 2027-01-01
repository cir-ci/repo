import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'

import { circi, CirciReporter } from '../../../src/index.ts'

const PHONE = { width: 320, height: 640 }

/** A project using the plugin the way a user does; the integration test drives it by environment. */
export default defineConfig({
  plugins: [
    circi({
      local: process.env['FIXTURE_LOCAL'] === '1',
      wait: process.env['FIXTURE_WAIT'] === '1',
      site: process.env['FIXTURE_SITE'] === '1',
    }),
  ],
  test: {
    ...(process.env['FIXTURE_OWN_REPORTER'] ? { reporters: [new CirciReporter()] } : {}),
    // A string, which Vitest accepts as well as a list.
    ...(process.env['FIXTURE_REPORTERS'] ? { reporters: process.env['FIXTURE_REPORTERS'] } : {}),
    include: [process.env['FIXTURE_INCLUDE'] ?? 'shots.fixture.mjs'],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      instances: process.env['FIXTURE_TWO_BROWSERS']
        ? [
            { browser: 'chromium' },
            { browser: 'chromium', name: 'phone', viewport: PHONE, exclude: ['plain.*'] },
          ]
        : [{ browser: 'chromium' }],
    },
  },
})
