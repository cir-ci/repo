import { playwright } from '@vitest/browser-playwright'
import type { ViteUserConfig } from 'vitest/config'

/** What every project of this fixture shares: headless Chromium over the `*.fixture.mjs` files. */
export const browserTest = (): NonNullable<ViteUserConfig['test']> => ({
  include: ['*.fixture.mjs'],
  browser: {
    enabled: true,
    headless: true,
    provider: playwright(),
    instances: [{ browser: 'chromium' }],
  },
})
