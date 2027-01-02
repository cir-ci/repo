import { circiTokensCss } from '@circi/ui/tokens-css'
import { circiPlugin } from '@circi/vitest-config/circi-plugin.ts'
import web from '@circi/vitest-config/vitest.web.config.ts'

import { fakeFiles } from './visual/fake-files.ts'

const root = import.meta.dirname

export default web(root, {
  // Fills the token variables into @circi/ui's global.css, as the real build does.
  plugins: [circiTokensCss(), fakeFiles('pic-')],
  // Only the visual run (`pnpm test:visual:pages`, which builds @circi/vitest first) loads these.
  visual: async () => [
    await circiPlugin((id) => import(id), { name: 'web-chromium', wait: true, root }),
    fakeFiles(),
  ],
})
